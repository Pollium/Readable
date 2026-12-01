import { toError } from '../http/ApiError';
import { ArgsOf, CallArgs, filledPath, isComplete, pathOf, PathValues, request } from '../http/call';
import { cache } from './cache';
import { Rollback } from './data';
import { Endpoint } from '@pollium/readable-contracts/routing';
import { useCallback, useInsertionEffect, useMemo, useRef, useState } from 'react';

type Resource = Pick<Endpoint, 'path'>;

export interface MutationCall{
    path: PathValues;
    query?: object;
}

export interface MutationOptions<O, I = never>{
    base?: string;
    path?: PathValues;
    invalidates?: readonly Resource[];
    onSuccess?: (data: O) => void;
    optimistic?: (input: I, call: MutationCall) => Rollback | void;
}

export interface Mutation<I, O, Q extends object = object>{
    run: (...args: ArgsOf<I, 'json', Q>) => Promise<O>;
    loading: boolean;
    error: Error | undefined;
    reset: () => void;
}

const isAncestor = (path: string, of: string): boolean => of.startsWith(`${path}/`);

const patternOf = ({ path }: Resource): RegExp =>
    new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:\w+/g, '[^/]+')}$`);

const matching = (resources: readonly Resource[]) => {
    const patterns = resources.map(patternOf);
    return (path: string) => patterns.length === 0 || patterns.some((pattern) => pattern.test(path));
};

export const invalidate = (...resources: readonly Resource[]): Promise<void> => cache.refresh(matching(resources));

export const markStale = (...resources: readonly Resource[]): void => cache.markStale(matching(resources));

export const refreshAfter = (
    method: string,
    changed: string,
    invalidates: readonly Resource[] = [],
    base = ''
): Promise<void> => {
    const patterns = invalidates.map(patternOf);
    const onBranch = (path: string) => isAncestor(path, changed)
        || (method !== 'DELETE' && (path === changed || isAncestor(changed, path)));

    return cache.refresh((path, entryBase) => (entryBase === base && onBranch(path)) || patterns.some((pattern) => pattern.test(path)));
};

// run and reset are the same function on every render, and the mutation the same object while its state
// holds, so a component can hand them to memoized children and effects; run calls with the options of the
// last render.
export const useMutation = <I, O, Q extends object = object>(
    endpoint: Endpoint<I, O, Q>,
    options: MutationOptions<O, I> = {}
): Mutation<I, O, Q> => {
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<Error | undefined>(undefined);
    // Set before any layout effect runs, so a child that calls run from its own sees this render's options.
    const latest = useRef({ endpoint, options });
    useInsertionEffect(() => {
        latest.current = { endpoint, options };
    });

    const run = useCallback(async (...[args]: ArgsOf<I, 'json', Q>): Promise<O> => {
        const { endpoint: called, options: { base, path, invalidates, onSuccess, optimistic } } = latest.current;
        const merged: CallArgs<unknown> = { base, ...args, path: { ...path, ...args?.path } };
        const refresh = () => refreshAfter(called.method, pathOf(called.path, merged.path), invalidates, merged.base);
        // An optimistic change shows before the request leaves. When the api refuses, it is rolled back
        // and the branch refreshes, so the api's answer replaces whatever the rollback could not restore.
        const sent = async (): Promise<O> => {
            const rollback = optimistic?.(merged.body as I, { path: filledPath(merged.path), query: merged.query });
            try{
                return await request(called, merged) as O;
            }catch(cause: unknown){
                if(typeof rollback === 'function'){
                    rollback();
                    if(isComplete(called.path, merged.path)) void refresh();
                }
                throw cause;
            }
        };
        setLoading(true);
        setError(undefined);

        try{
            const data = await sent();
            void refresh();
            onSuccess?.(data);
            return data;
        }catch(cause: unknown){
            setError(toError(cause));
            throw cause;
        }finally{
            setLoading(false);
        }
    }, []);
    const reset = useCallback(() => setError(undefined), []);

    return useMemo(() => ({ run, loading, error, reset }), [run, loading, error, reset]);
};
