import { ClassMetadata } from '../app/metadata';
import { HttpMethod, Endpoint } from '@pollium/readable-contracts/routing';
import { Paginated, RawResponse, RedirectResponse } from './responses';
import { takeBodyAsStream } from './stream-body';
import { getParamResolvers } from './params';
import { getMiddleware, getRateLimit } from './middleware';
import { FastifyReply, FastifyRequest, RouteGenericInterface, FastifyInstance } from 'fastify';
import { Readable } from 'node:stream';

export interface RouteDefinition{
    path: string;
    method: HttpMethod;
    handlerName: string | symbol;
    absolute: boolean;
    bodyLimit?: number;
    body?: RouteBody;
}

export type RouteBody = 'stream';

export interface RouteOptions{
    method?: HttpMethod;
    bodyLimit?: number;
    body?: RouteBody;
}

export interface StatusBinding{
    handlerName: string | symbol;
    code: number;
}

export type Handler = (
    req: FastifyRequest<RouteGenericInterface>,
    reply: FastifyReply
) => unknown;

const prefixByController = new WeakMap<object, string>();
const statusByHandler = new ClassMetadata<StatusBinding>();
export const routesByController = new ClassMetadata<RouteDefinition>();

export const Controller = (prefix: string): ClassDecorator => {
    return (target) => {
        prefixByController.set(target, prefix);
    };
};

export const getControllerPrefix = (ctor: object): string | undefined => {
    return prefixByController.get(ctor);
};

export const Route = <I, O>(
    route: string | Endpoint<I, O>,
    options: HttpMethod | RouteOptions = 'GET'
): MethodDecorator => {
    return (target, handlerName) => {
        const { method = 'GET', bodyLimit, body } = typeof options === 'string' ? { method: options } : options;
        const definition = typeof route === 'string'
            ? { path: route, method, absolute: false }
            : { path: route.path, method: route.method, absolute: true };

        routesByController.append(target.constructor, { ...definition, bodyLimit, body, handlerName });
    };
};

export const Status = (code: number): MethodDecorator => {
    return (target, handlerName) => {
        statusByHandler.append(target.constructor, { handlerName, code });
    };
};

export const getStatus = (
    ctor: object, 
    handlerName: string | symbol
): number | undefined => {
    return statusByHandler
        .get(ctor)
        .find((binding) => binding.handlerName === handlerName)?.code;
};

// A stream that fails before its first byte is answered as an error, and that answer is not the
// stream: Fastify has already copied the stream's headers onto the raw response, so they go from both.
const unsentOnFailure = (reply: FastifyReply, body: Readable, names: string[]) => {
    body.once('error', () => {
        if(reply.raw.headersSent) return;
        for(const name of names){
            reply.removeHeader(name);
            reply.raw.removeHeader(name);
        }
    });
};

// Vary adds to what CORS already varies on instead of replacing it.
const varyOn = (reply: FastifyReply, value: string) => {
    const vary = reply.getHeader('vary');
    reply.header('vary', vary === undefined ? value : `${String(vary)}, ${value}`);
};

const sendRaw = (reply: FastifyReply, { body, contentType, headers }: RawResponse) => {
    const names = ['content-type'];
    for(const [name, value] of Object.entries(headers)){
        if(name.toLowerCase() === 'vary') varyOn(reply, String(value));
        else{
            reply.header(name, value);
            names.push(name);
        }
    }

    if(body instanceof Readable) unsentOnFailure(reply, body, names);
    return reply.type(contentType).send(body);
};

export default abstract class BaseController{
    async register(app: FastifyInstance, prefix: string){
        const routes = routesByController.get(this.constructor);
        for(const route of routes.filter((route) => route.absolute)){
            this.#mount(app, route);
        }

        const written = routes.filter((route) => !route.absolute);
        if(written.length === 0) return;

        await app.register(async (scope) => {
            for(const route of written){
                this.#mount(scope, route);
            }
        }, { prefix });
    }

    #mount(scope: FastifyInstance, route: RouteDefinition){
        if(route.body !== 'stream'){
            this.#route(scope, route);
            return;
        }

        void scope.register(async (streaming) => {
            takeBodyAsStream(streaming);
            this.#route(streaming, route);
        });
    }

    #route(scope: FastifyInstance, route: RouteDefinition){
        const middlewares = getMiddleware(this.constructor, route.handlerName);

        scope.route({
            method: route.method,
            url: route.path,
            bodyLimit: route.bodyLimit,
            config: { rateLimit: getRateLimit(this.constructor, route.handlerName) },
            preHandler: middlewares.map((mw) => async (req, reply) => await mw(req, reply)),
            handler: this.#wrap(route.handlerName)
        });
    }

    #wrap(handlerName: string | symbol): Handler{
        const method = (Reflect.get(this, handlerName) as (...args: unknown[]) => unknown).bind(this);
        const override = getStatus(this.constructor, handlerName);
        const resolvers = getParamResolvers(this.constructor, handlerName);

        return async (req, reply) => {
            const boxes = await Promise.all(Array.from(resolvers, async (resolve) => {
                const arg = resolve === undefined ? undefined : resolve(req, reply);
                return { arg: arg instanceof Promise ? await arg : arg };
            }));
            const result = await method(...boxes.map((box) => box.arg));

            if(reply.sent) return;

            if(result instanceof RawResponse){
                return sendRaw(reply.status(override ?? result.status), result);
            }

            if(result instanceof RedirectResponse){
                return reply.redirect(result.url, result.status);
            }

            if(result instanceof Paginated){
                return reply
                    .status(override ?? 200)
                    .send({
                        data: result.items,
                        meta: result.meta
                    });
            }

            if(result === undefined || result === null){
                return reply.status(override ?? 204).send();
            }

            return reply.status(override ?? 200).send({ data: result });
        };
    }
}
