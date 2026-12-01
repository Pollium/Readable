import 'reflect-metadata';
import { BaseModel } from '../lib/database/models';
import { ConnectionWaitError } from '../lib/app/errors';
import { answerOf } from '../lib/app/error-answers';
import { DatabaseOptions } from '../lib/database/data-source';
import { Column, DataSource, Entity, EntityManager } from 'typeorm';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openSqlite } from './sqlite';

@Entity()
class LiteJob extends BaseModel{
    @Column()
    title!: string;
}

const ROUNDS = 40;
const WAIT_MS = 100;

let dir: string;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const tick = () => pause(1);

// Resolves once its transaction has written its first row and is still open.
const midway = () => {
    let reach!: () => void;
    const reached = new Promise<void>((resolve) => reach = resolve);
    return { reach, reached };
};

// A database file of its own for each test, as VOLT keeps its data.
const open = (options?: DatabaseOptions): Promise<DataSource> =>
    openSqlite([LiteJob], `sqlite:${join(dir, crypto.randomUUID())}.db`, options);

const job = (manager: EntityManager, title: string) => manager.save(manager.create(LiteJob, { title }));

const titles = async (dataSource: DataSource): Promise<string[]> => {
    const jobs = await dataSource.getRepository(LiteJob).find({ order: { title: 'ASC' } });
    return jobs.map(({ title }) => title);
};

// A transaction begun on a query runner of the caller's own, as TypeORM's own callers begin theirs.
const onQueryRunner = async (dataSource: DataSource, work: (manager: EntityManager) => Promise<unknown>) => {
    const queryRunner = dataSource.createQueryRunner();
    await queryRunner.startTransaction();
    try{
        await work(queryRunner.manager);
        await queryRunner.commitTransaction();
    }catch(error){
        await queryRunner.rollbackTransaction();
        throw error;
    }finally{
        await queryRunner.release();
    }
};

beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'readable-sqlite-transactions-'));
});

afterAll(() => rm(dir, { recursive: true, force: true }));

describe('transactions on SQLite', () => {
    it('writes every row when saves, transactions and query runners all write at once', async () => {
        const dataSource = await open();
        const jobs = dataSource.getRepository(LiteJob);

        const writes = Array.from({ length: ROUNDS }, (_, round) => [
            jobs.save(jobs.create({ title: `save ${round}` })),
            dataSource.transaction(async (manager) => {
                await job(manager, `transaction ${round}`);
                await tick();
                await job(manager, `transaction ${round} again`);
            }),
            onQueryRunner(dataSource, (manager) => job(manager, `runner ${round}`)),
            jobs.save(jobs.create({ title: `removed ${round}` })).then((saved) => jobs.remove(saved)),
            jobs.insert(jobs.create({ title: `insert ${round}` }))
        ]).flat();
        const failures = (await Promise.allSettled(writes)).filter((write) => write.status === 'rejected');

        expect(failures).toEqual([]);
        await expect(jobs.count()).resolves.toBe(ROUNDS * 5);
        await dataSource.destroy();
    });

    it('completes a transaction opened inside another, through its manager or the root one', async () => {
        const dataSource = await open();
        const jobs = dataSource.getRepository(LiteJob);

        const seen = await dataSource.transaction(async (manager) => {
            await job(manager, 'outer');
            await manager.transaction((inner) => job(inner, 'savepoint'));
            await manager.transaction(async (inner) => {
                await job(inner, 'undone');
                throw new Error('inner');
            }).catch(() => undefined);
            await dataSource.transaction((root) => job(root, 'root'));
            return jobs.count();
        });

        expect(seen).toBe(3);
        await expect(titles(dataSource)).resolves.toEqual(['outer', 'root', 'savepoint']);
        await dataSource.destroy();
    });

    it('rolls back a transaction that throws and lets the save and the query runner behind it write', async () => {
        const dataSource = await open();
        const jobs = dataSource.getRepository(LiteJob);
        const first = midway();

        const failed = dataSource.transaction(async (manager) => {
            await job(manager, 'undone');
            first.reach();
            await tick();
            throw new Error('refused');
        });
        await first.reached;
        const saved = jobs.save(jobs.create({ title: 'saved' }));
        const run = onQueryRunner(dataSource, (manager) => job(manager, 'runner'));

        await expect(failed).rejects.toThrow('refused');
        await expect(saved).resolves.toBeDefined();
        await expect(run).resolves.toBeUndefined();
        await expect(titles(dataSource)).resolves.toEqual(['runner', 'saved']);
        await dataSource.destroy();
    });

    it('runs a statement outside any transaction after the open one, never between its writes', async () => {
        const dataSource = await open();
        const jobs = dataSource.getRepository(LiteJob);
        const first = midway();

        const written = dataSource.transaction(async (manager) => {
            await job(manager, 'first');
            first.reach();
            await tick();
            await job(manager, 'second');
        });
        await first.reached;
        const counted = await jobs.count();

        await written;
        expect(counted).toBe(2);
        await dataSource.destroy();
    });

    it('fails a root manager call that lost its transaction after the wait, and commits the transaction', async () => {
        const dataSource = await open({ connectionWaitMs: WAIT_MS });
        // Runs a call without the transaction's AsyncLocalStorage store, as a runtime that loses it across
        // await, or a TypeORM listener, would.
        const storeless = AsyncLocalStorage.snapshot();

        const outcome = await dataSource.transaction(async (manager) => {
            await job(manager, 'before');
            const started = performance.now();
            const failure = await storeless(() => dataSource.manager.count(LiteJob)).catch((error) => error);
            const waited = performance.now() - started;
            await job(manager, 'after');
            return { failure, waited };
        });

        expect(outcome.failure).toBeInstanceOf(ConnectionWaitError);
        expect((outcome.failure as Error).message).toContain('inside that transaction, outside its own manager');
        expect(answerOf(outcome.failure).message).toBe('Server::Internal');
        // A timer may fire a few milliseconds early by the performance clock.
        expect(outcome.waited).toBeGreaterThanOrEqual(WAIT_MS - 5);
        await expect(titles(dataSource)).resolves.toEqual(['after', 'before']);
        await dataSource.destroy();
    });

    it('lets a line of short transactions that outlasts the wait run to its end', async () => {
        const dataSource = await open({ connectionWaitMs: WAIT_MS });
        const started = performance.now();

        // Each holds the connection a quarter of the wait, so the last in line waits for longer than it.
        const writes = Array.from({ length: 12 }, (_, round) => dataSource.transaction(async (manager) => {
            await job(manager, `short ${round}`);
            await pause(WAIT_MS / 4);
        }));
        const counted = dataSource.getRepository(LiteJob).count();
        const failures = (await Promise.allSettled(writes)).filter((write) => write.status === 'rejected');

        expect(failures).toEqual([]);
        await expect(counted).resolves.toBe(12);
        expect(performance.now() - started).toBeGreaterThan(WAIT_MS * 2);
        await dataSource.destroy();
    });
});
