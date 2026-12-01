import { Target } from '../http/call';
import { useSession } from '../session/session';
import { cache, Retry } from './cache';
import { dataOf, gateOf, queryOf } from './gate';
import { poll } from './poll';
import { argsOf, filled, GivenArg, isReady, keyOf, Pending, QueryTarget, sourceOf, TargetArgs } from './source';
import { Endpoint } from '@pollium/readable-contracts/routing';
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';

export interface Query<T, O = T>{
    data: T | null;
    loading: boolean;
    fetching: boolean;
    error: Error | undefined;
    reload: () => void;
    set: (data: O) => void;
}

export type Upstream = Pick<Query<unknown>, 'data' | 'loading' | 'error' | 'reload'>;

export type Poll<O> = number | false | ((data: O | null) => number | false);

export interface QueryOptions<O, T>{
    select?: (data: O) => T;
    enabled?: boolean;
    fresh?: boolean;
    dependsOn?: Upstream | readonly Upstream[];
    staleMs?: number;
    keepMs?: number;
    pollMs?: Poll<O>;
    retry?: Retry;
}

export interface FetchOptions{
    staleMs?: number;
    retry?: Retry;
}

export { keyOf };
export type { GivenArg, Pending, QueryTarget, TargetArgs };

const unsubscribed = () => undefined;

export const prefetch = async <I, O, Q extends object = object>(
    endpoint: Endpoint<I, O, Q>,
    ...args: GivenArg<QueryTarget<I, Q>, Q>
): Promise<O | null> => {
    const [given = {}] = argsOf<Target, never>(args);
    const target = filled(given);
    if(!isReady(endpoint, target)) return null;

    const key = keyOf(endpoint, target);
    cache.ensure(key, sourceOf(endpoint, target));
    await cache.fetch(key);

    const { data, error, landed } = cache.snapshot(key);
    return landed && error === undefined ? data as O : null;
};

// Like prefetch it answers what it read, but it throws what the api refused, or a missing path param,
// where prefetch answers null.
export const fetchQuery = async <I, O, Q extends object = object>(
    endpoint: Endpoint<I, O, Q>,
    ...args: TargetArgs<QueryTarget<I, Q>, Q, FetchOptions>
): Promise<O> => {
    const [given = {}, { staleMs = 30_000, retry } = {}] = argsOf<Target, FetchOptions>(args);
    const target = filled(given);
    const key = keyOf(endpoint, target);
    cache.ensure(key, sourceOf(endpoint, target));

    const before = cache.snapshot(key);
    await cache.fetch(key, { maxAge: staleMs, retry });
    const after = cache.snapshot(key);
    if(after !== before && after.error !== undefined) throw after.error;
    return after.data as O;
};

export const useQuery = <I, O, T = O, Q extends object = object>(
    endpoint: Endpoint<I, O, Q>,
    ...args: TargetArgs<QueryTarget<I, Q> | Pending, Q, QueryOptions<O, T>>
): Query<T, O> => {
    const [given = {}, options = {}] = argsOf<Target | Pending, QueryOptions<O, T>>(args);
    const { select, enabled = true, fresh = false, dependsOn, staleMs = 30_000, keepMs, pollMs = false, retry } = options;
    const target = given && filled(given);
    const gate = gateOf(dependsOn, enabled);
    const ready = gate.open && Boolean(target) && isReady(endpoint, target || {});
    const key = ready ? keyOf(endpoint, target || {}) : null;

    if(key !== null) cache.ensure(key, sourceOf(endpoint, target || {}), { keepMs, retry });

    const subscribe = useCallback(
        (listener: () => void) => key === null ? unsubscribed : cache.subscribe(key, listener),
        [key]
    );
    const snapshot = useSyncExternalStore(subscribe, () => cache.snapshot(key), () => cache.snapshot(key));
    const token = useSession();

    const maxAge = fresh ? 0 : staleMs;
    useEffect(() => {
        if(key !== null) void cache.fetch(key, { maxAge });
    }, [key, token, maxAge]);

    const every = typeof pollMs === 'function' ? pollMs(dataOf<O>(snapshot)) : pollMs;
    useEffect(() => {
        if(key === null || every === false || every <= 0 || snapshot.fetching) return;
        return poll(key, every);
    }, [key, every, snapshot]);

    const upstreamReload = gate.failed?.reload;
    const reload = useCallback(() => {
        if(upstreamReload !== undefined) return upstreamReload();
        if(key !== null) void cache.fetch(key, { force: true });
    }, [key, upstreamReload]);
    const set = useCallback((value: O) => {
        if(key !== null) cache.set(key, value);
    }, [key]);

    // The same object while nothing it holds changed, as the snapshot is, so it can be a dependency.
    const { waiting, failed } = gate;
    return useMemo(() => queryOf(snapshot, ready, { open: gate.open, waiting, failed }, select, reload, set), [snapshot, ready, waiting, failed, select, reload, set]);
};
