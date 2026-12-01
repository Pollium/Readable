import { ReadableDatabaseConfig } from '../app/config';
import { ConnectionWaitError } from '../app/errors';
import { dialectOf, sqlitePath } from './dialect';
import { DataSource, DataSourceOptions, Driver, EntityManager, QueryRunner } from 'typeorm';
import { AsyncLocalStorage } from 'node:async_hooks';
import { v7 as uuidv7 } from 'uuid';

export interface MigrationSource{
    migrations: Function[];
    tableName: string;
}

// What Readable decides itself from the environment and discovery; an app's options never replace these.
type ReadableKeys = 'type' | 'url' | 'database' | 'entities' | 'migrations' | 'migrationsTableName'
    | 'migrationsTransactionMode' | 'synchronize' | 'schema' | 'prepareDatabase';

type PostgresDataSourceOptions = Extract<DataSourceOptions, { type: 'postgres' }>;
type BetterSqlite3DataSourceOptions = Extract<DataSourceOptions, { type: 'better-sqlite3' }>;
type PrepareDatabase = NonNullable<BetterSqlite3DataSourceOptions['prepareDatabase']>;

// One set of options serves whichever dialect DATABASE_URL picks, so a key both drivers know is typed as
// Postgres types it: better-sqlite3 types poolSize as never, and ignores it. connectionWaitMs is Readable's
// own, for SQLite, and never reaches TypeORM.
export type DatabaseOptions = Partial<Omit<PostgresDataSourceOptions, ReadableKeys>>
    & Partial<Omit<BetterSqlite3DataSourceOptions, ReadableKeys | keyof PostgresDataSourceOptions>>
    & { prepareDatabase?: PrepareDatabase; connectionWaitMs?: number };

interface SqliteConnection{
    function(name: string, fn: () => string): unknown;
}

type Transaction = (...args: unknown[]) => Promise<unknown>;

const DEFAULT_CONNECTION_WAIT_MS = 30_000;

const migrationOptions = (migrations?: MigrationSource) => ({
    migrations: migrations?.migrations ?? [],
    ...(migrations === undefined ? {} : {
        migrationsTableName: migrations.tableName,
        migrationsTransactionMode: 'all' as const
    })
});

// SQLite has no uuidv7(), which BaseModel names as its id's default. Registering it on the connection lets
// SQL that leaves the id out work as it does on Postgres 18.
const registerUuidv7 = (then?: PrepareDatabase): PrepareDatabase => async (db: SqliteConnection) => {
    db.function('uuidv7', () => uuidv7());
    await then?.(db);
};

// TypeORM keeps a runner's depth to itself: it sends BEGIN at 0, a savepoint above, and the COMMIT or
// ROLLBACK that ends the transaction at 1.
type SqliteQueryRunner = QueryRunner & { transactionDepth: number };

interface Waiter{
    owner: object;
    since: number;
    resume: () => void;
    fail: () => void;
}

// SQLite's one connection, held by a transaction from its BEGIN to the COMMIT or ROLLBACK that ends it,
// or by one statement outside any transaction while it runs. Whoever asks while it is held waits its turn,
// first come first served.
//
// A wait made inside the transaction that holds the connection, through another manager than its own,
// waits for itself, and the holder never lets go. A waiter therefore fails once one holder has kept the
// connection for waitMs while it waited, and leaves the line: the holder and those behind keep their turns.
// The clock starts again each time the connection changes hands, so a line of holders that each let go
// within waitMs fails no one, however long it is. 0 waits forever.
class ConnectionTurns{
    holder: object | undefined;
    private waiting: Waiter[] = [];
    private handedAt = 0;
    private timer: ReturnType<typeof setTimeout> | undefined;

    constructor(private readonly waitMs: number){}

    async take(owner: object){
        if(this.holder === undefined){
            this.hand(owner);
            return;
        }

        // Made as the wait begins, so its stack names the call that waited rather than the timer.
        const timedOut = this.waitMs > 0 ? new ConnectionWaitError(this.waitMs) : undefined;
        await new Promise<void>((resume, reject) => {
            this.waiting.push({ owner, since: performance.now(), resume, fail: () => reject(timedOut) });
            if(this.timer === undefined) this.watch();
        });
    }

    give(owner: object){
        if(this.holder !== owner) return;
        const next = this.waiting.shift();
        this.hand(next?.owner);
        next?.resume();
    }

    private hand(owner: object | undefined){
        this.holder = owner;
        this.handedAt = performance.now();
        this.watch();
    }

    // A waiter is due waitMs after the holder took the connection or after it began to wait, whichever is
    // later. The line is in the order they began, so its first is due first, and one timer serves them all.
    private dueOf(waiter: Waiter){
        return Math.max(this.handedAt, waiter.since) + this.waitMs;
    }

    private watch(){
        clearTimeout(this.timer);
        this.timer = undefined;
        const [first] = this.waiting;
        if(first === undefined || this.waitMs === 0) return;
        this.timer = setTimeout(() => this.expire(), this.dueOf(first) - performance.now());
    }

    private expire(){
        const now = performance.now();
        const kept = this.waiting.findIndex((waiter) => this.dueOf(waiter) > now);
        const expired = this.waiting.splice(0, kept === -1 ? this.waiting.length : kept);
        this.watch();
        for(const waiter of expired) waiter.fail();
    }
}

// A statement outside any transaction waits its turn too. On one connection it would run inside whichever
// transaction is open: a read would see writes that may still roll back, and a write would roll back with
// them.
const takeTurns = (runner: SqliteQueryRunner, turns: ConnectionTurns): SqliteQueryRunner => {
    const query = runner.query.bind(runner);
    const start = runner.startTransaction.bind(runner);
    const commit = runner.commitTransaction.bind(runner);
    const rollback = runner.rollbackTransaction.bind(runner);

    runner.query = (async (...args: Parameters<QueryRunner['query']>) => {
        if(turns.holder === runner) return query(...args);
        const statement = {};
        await turns.take(statement);
        try{
            return await query(...args);
        }finally{
            turns.give(statement);
        }
    }) as QueryRunner['query'];

    runner.startTransaction = async (isolationLevel) => {
        if(runner.transactionDepth === 0) await turns.take(runner);
        try{
            await start(isolationLevel);
        }finally{
            if(runner.transactionDepth === 0) turns.give(runner);
        }
    };

    // A COMMIT that fails leaves the transaction open, for its owner to roll back.
    runner.commitTransaction = async () => {
        try{
            await commit();
        }finally{
            if(runner.transactionDepth === 0) turns.give(runner);
        }
    };

    // A ROLLBACK that fails ends the turn anyway: SQLite has rolled back already, or nothing can save the
    // transaction, and holding on would leave every later statement waiting.
    runner.rollbackTransaction = async () => {
        const ending = runner.transactionDepth <= 1;
        try{
            await rollback();
        }finally{
            if(ending) turns.give(runner);
        }
    };

    return runner;
};

// better-sqlite3 has one connection, and TypeORM's driver hands every caller the same query runner, so
// everything that opens a transaction (dataSource.transaction, save and remove, a query runner's own
// startTransaction) shares one depth. Two that start together both send BEGIN, and the second fails with
// "cannot start a transaction within a transaction"; or a save finds another's transaction open, writes
// inside it, and is rolled back with it. Each caller therefore gets a runner of its own, and they take
// turns on the connection.
//
// A transaction opened through the manager a transaction hands its callback is a savepoint on that
// runner. Inside a root manager's transaction, the root manager and the models' own methods go through
// its runner too, as they did when there was one: a transaction they open is a savepoint, where it would
// otherwise wait for the one it is inside.
export const serializeTransactions = (dataSource: DataSource, waitMs = DEFAULT_CONNECTION_WAIT_MS) => {
    const { driver, manager } = dataSource;
    const turns = new ConnectionTurns(waitMs);
    const inside = new AsyncLocalStorage<QueryRunner>();
    const own = driver.createQueryRunner.bind(driver);
    const Runner = own('master').constructor as new (driver: Driver) => SqliteQueryRunner;

    // Every runner keeps its prepared statements in the cache of the driver's own, which the driver drops
    // with its connection.
    driver.createQueryRunner = (mode) => {
        const current = inside.getStore();
        if(current !== undefined && current === turns.holder) return current;

        const { stmtCache } = own(mode) as unknown as { stmtCache: unknown };
        return takeTurns(Object.assign(new Runner(driver), { stmtCache }), turns);
    };

    const transaction = manager.transaction.bind(manager) as Transaction;
    const followed = (work: Function) => (transactional: EntityManager) =>
        inside.run(transactional.queryRunner!, () => work(transactional));
    manager.transaction = ((...args: unknown[]) => transaction(
        ...args.map((arg) => typeof arg === 'function' ? followed(arg) : arg)
    )) as EntityManager['transaction'];
};

const sqliteOptions = (
    database: ReadableDatabaseConfig,
    entities: Function[],
    migrations: MigrationSource | undefined,
    { prepareDatabase, ...options }: DatabaseOptions
): DataSourceOptions => ({
    ...options as Partial<BetterSqlite3DataSourceOptions>,
    type: 'better-sqlite3',
    database: sqlitePath(database.url),
    synchronize: database.synchronize,
    entities,
    prepareDatabase: registerUuidv7(prepareDatabase),
    ...migrationOptions(migrations)
});

const postgresOptions = (
    database: ReadableDatabaseConfig,
    entities: Function[],
    migrations: MigrationSource | undefined,
    options: DatabaseOptions
): DataSourceOptions => ({
    ...Object.fromEntries(Object.entries(options).filter(([key]) => key !== 'prepareDatabase')),
    type: 'postgres',
    url: database.url,
    schema: database.schema,
    synchronize: database.synchronize,
    entities,
    ...migrationOptions(migrations)
});

export const createDataSource = (
    database: ReadableDatabaseConfig,
    entities: Function[],
    migrations?: MigrationSource,
    { connectionWaitMs, ...options }: DatabaseOptions = {}
): DataSource => {
    if(dialectOf(database.url) === 'sqlite'){
        const dataSource = new DataSource(sqliteOptions(database, entities, migrations, options));
        serializeTransactions(dataSource, connectionWaitMs);
        return dataSource;
    }

    const dataSource = new DataSource(postgresOptions(database, entities, migrations, options));
    if(database.timestamptz){
        Object.assign(dataSource.driver.mappedDataTypes, { createDate: 'timestamptz', updateDate: 'timestamptz' });
    }
    return dataSource;
};
