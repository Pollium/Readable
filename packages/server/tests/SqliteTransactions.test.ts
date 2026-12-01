import 'reflect-metadata';
import { BaseModel } from '../lib/database/models';
import { Column, DataSource, Entity, EntityManager } from 'typeorm';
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

let dir: string;

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

// Resolves once its transaction has written its first row and is still open.
const midway = () => {
    let reach!: () => void;
    const reached = new Promise<void>((resolve) => reach = resolve);
    return { reach, reached };
};

// A database file of its own for each test, as VOLT keeps its data.
const open = (): Promise<DataSource> => openSqlite([LiteJob], `sqlite:${join(dir, crypto.randomUUID())}.db`);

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
});
