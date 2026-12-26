import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import BaseGateway, { closeGateways, websocketOptions } from '../gateway/Gateway';
import BaseQueue from '../queues/BaseQueue';
import { ValidationError, RateLimitError, ConfigError, RequestProtocolError } from './errors';
import { answerOf } from './error-answers';
import { ApiError } from '@pollium/readable-contracts/http';
import { LogLevel, logger } from './logger';
import { broadcast } from '../events/Broadcast';
import { closeTransport } from '../events/transports';
import { configure, isConfigured } from './config';
import { registerCompression } from './compression';
import { eventBus, registerEventGroup } from '../events/EventBus';
import { Discovered, MountedController } from './discovery';
import { hasRedis, redis } from './redis';
import { HttpOptions, applyHttpOptions } from './http-options';
import { TRACE_ID_HEADER, registerTracing } from './trace';
import Fastify, { LogController, FastifyInstance, FastifyBaseLogger } from 'fastify';
import { DataSource } from 'typeorm';

export interface BuildOptions{
    queues?: boolean;
}

export interface ApplicationLog{
    level: string;
    pretty: boolean;
}

export interface ApplicationOptions extends HttpOptions{
    // Names the app's event and relay channels when nothing called configure(), as readable() does.
    name?: string;
    port: number;
    corsOrigins: string[];
    publicPaths?: string[];
    log: ApplicationLog;
    discover: () => Promise<Discovered>;
    createDataSource?: (entities: Function[]) => DataSource;
    plugins?: (app: FastifyInstance) => Promise<void>;
    afterDatabase?: (dataSource: DataSource) => Promise<void>;
    afterMount?: (discovered: Discovered) => void;
}

export interface ListenTarget{
    start(): Promise<void>;
    stop(): Promise<void>;
}

// The event bus, broadcast and transport belong to the process; the last app to stop closes them.
const running = new Set<Application>();

export default class Application{
    #app!: FastifyInstance;
    #dataSource?: DataSource;
    #queues: BaseQueue<unknown>[] = [];
    #options: ApplicationOptions;

    constructor(options: ApplicationOptions){
        this.#options = options;
    }

    get dataSource(): DataSource | undefined{
        return this.#dataSource;
    }

    async build({ queues: startQueues = true }: BuildOptions = {}): Promise<FastifyInstance>{
        if(!isConfigured()) configure({ name: this.#options.name ?? 'readable', jwtSecret: null, redis: null, storage: null });
        running.add(this);
        applyHttpOptions(this.#options);
        logger.configure({
            level: this.#options.log.level as LogLevel,
            pretty: this.#options.log.pretty
        });
        this.#app = Fastify({
            trustProxy: ['loopback', 'linklocal', 'uniquelocal'],
            logController: new LogController({ disableRequestLogging: true }),
            ...this.#options.fastify,
            loggerInstance: logger.raw as FastifyBaseLogger
        });
        registerTracing(this.#app);

        await this.#app.register(cors, {
            delegator: (req, resolve) => {
                const open = this.#options.publicPaths?.some((path) => req.url.startsWith(path)) ?? false;

                resolve(null, {
                    origin: open || this.#options.corsOrigins.includes('*') ? true : this.#options.corsOrigins,
                    credentials: !open,
                    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
                    exposedHeaders: [TRACE_ID_HEADER, ...this.#options.exposedHeaders ?? []]
                });
            }
        });
        // Counted in Redis when the app has it, so every instance shares a limit; in memory otherwise.
        await this.#app.register(rateLimit, {
            global: false,
            redis: hasRedis() ? redis : undefined,
            nameSpace: 'rl:',
            errorResponseBuilder: () => RateLimitError.TooManyRequests()
        });
        await registerCompression(this.#app);
        if(this.#options.plugins) await this.#options.plugins(this.#app);

        const discovered = await this.#options.discover();
        if(startQueues) this.#requireRedisFor(discovered.queues);

        await this.#openDatabase(discovered.entities);

        this.#registerErrorHandler();
        this.#app.setNotFoundHandler(() => {
            throw RequestProtocolError.NotFound();
        });
        this.#registerRequestLogging();
        await this.#mountControllers(discovered.controllers);
        this.#app.get('/health', async () => ({ status: 'ok' }));
        await this.#openWebsocket(discovered.gateways);
        this.#mountGateways(discovered.gateways);
        discovered.events.forEach(registerEventGroup);
        this.#options.afterMount?.(discovered);
        if(startQueues) this.#startQueues(discovered.queues);

        return this.#app;
    }

    async start(){
        await this.build();
        await this.#app.listen({ port: this.#options.port, host: this.#options.host ?? '0.0.0.0' });
    }

    async stop(){
        await closeGateways(this.#app);
        await this.#app.close();
        await Promise.all(this.#queues.map((queue) => queue.close()));
        running.delete(this);
        if(running.size === 0){
            await eventBus.close();
            await broadcast.close();
            await closeTransport();
        }
        await this.#dataSource?.destroy();
    }

    async #openDatabase(entities: Function[]){
        if(!this.#options.createDataSource) return;

        this.#dataSource = this.#options.createDataSource(entities);
        await this.#dataSource.initialize();
        if(this.#options.afterDatabase) await this.#options.afterDatabase(this.#dataSource);
    }

    #registerErrorHandler(){
        this.#app.setErrorHandler((err, req, reply) => {
            const answer = answerOf(err, this.#options.mapError);

            if(answer.statusCode >= 500){
                logger.error(`${req.method} ${req.url}`, err, { scope: 'http', statusCode: answer.statusCode });
            }

            const payload: ApiError = { error: answer.message };
            if(err instanceof ValidationError) payload.errors = err.errors;

            reply.status(answer.statusCode).send(payload);
        });
    }

    #registerRequestLogging(){
        this.#app.addHook('onResponse', (req, reply, done) => {
            logger.debug(`${req.method} ${req.url}`, {
                scope: 'http',
                statusCode: reply.statusCode,
                ms: Math.round(reply.elapsedTime)
            });
            done();
        });
    }

    async #mountControllers(controllers: MountedController[]){
        for(const { prefix, Controller } of controllers){
            await new Controller().register(this.#app, prefix);
        }
    }

    async #openWebsocket(gateways: Array<new () => BaseGateway>){
        if(gateways.length === 0 || this.#app.hasDecorator('websocketServer')) return;

        await this.#app.register(websocket, websocketOptions);
    }

    #mountGateways(gateways: Array<new () => BaseGateway>){
        for(const Gateway of gateways){
            new Gateway().register(this.#app);
        }
    }

    // A queue keeps its jobs in Redis: without it the app would boot and lose every job it was given.
    #requireRedisFor(queues: Array<new () => BaseQueue<unknown>>){
        if(queues.length > 0 && !hasRedis()) throw ConfigError.MissingEnv('REDIS_HOST');
    }

    #startQueues(queues: Array<new () => BaseQueue<unknown>>){
        for(const Queue of queues){
            const queue = new Queue();
            queue.startWorker();
            this.#queues.push(queue);
        }
    }
}

export const listen = (app: ListenTarget, failed = 'Failed to start server') => {
    app.start().catch((err) => {
        logger.error(failed, err);
        process.exit(1);
    });

    for(const signal of ['SIGTERM', 'SIGINT'] as const){
        process.on(signal, () => {
            app.stop().finally(() => process.exit(0));
        });
    }
};
