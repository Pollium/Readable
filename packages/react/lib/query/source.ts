import { Body, filledPath, isComplete, pathOf, request, searchOf, Target, TargetOf } from '../http/call';
import { Source } from './cache';
import { Endpoint } from '@pollium/readable-contracts/routing';

export type QueryTarget<I, Q extends object = object> = TargetOf<Q> & Body<I>;

// The target may be left out only when its query has no required key.
export type GivenArg<Given, Q extends object> = {} extends Q ? [given?: Given] : [given: Given];

export type TargetArgs<Given, Q extends object, Options> = [...GivenArg<Given, Q>, options?: Options];

export type Pending = false | null | undefined | '' | 0;

// What a query requires is checked where it is called; inside, the arguments read the same for any query.
export const argsOf = <Given, Options>(args: readonly unknown[]) => args as [given?: Given, options?: Options];

const headersKey = (headers: Target['headers']): string => headers === undefined
    ? ''
    : ` ${JSON.stringify(Object.entries(headers).sort(([a], [b]) => a.localeCompare(b)))}`;

const bodyKey = (body: unknown): string => body === undefined ? '' : ` ${JSON.stringify(body)}`;

export const keyOf = (
    endpoint: Pick<Endpoint, 'method' | 'path'>,
    { base = '', path, query, headers, body }: Target & { body?: unknown }
): string => `${endpoint.method} ${base}${pathOf(endpoint.path, path)}${searchOf(query)}${headersKey(headers)}${bodyKey(body)}`;

export const idOf = (endpoint: Pick<Endpoint, 'method' | 'path'>): string => `${endpoint.method} ${endpoint.path}`;

// The defaults are read once, so the answer is asked for and kept under the same path.
export const filled = <T extends Target>(target: T): T => ({ ...target, path: filledPath(target.path) });

export const isReady = (endpoint: Pick<Endpoint, 'path'>, target: Target): boolean => isComplete(endpoint.path, target.path);

export const sourceOf = (endpoint: Pick<Endpoint, 'method' | 'path'>, target: Target & { body?: unknown }): Source => ({
    endpoint: idOf(endpoint),
    path: pathOf(endpoint.path, target.path),
    base: target.base ?? '',
    target,
    load: () => request(endpoint, target)
});
