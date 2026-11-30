import { del, get, post, QueryOf } from '@pollium/readable-contracts/routing';
import { describe, expect, expectTypeOf, it } from 'vitest';

interface NoteFilter{
    status?: 'open' | 'archived';
}

describe('an endpoint', () => {
    it('carries the query it declares, named by QueryOf', () => {
        expectTypeOf<QueryOf<ReturnType<typeof get<string[], NoteFilter>>>>().toEqualTypeOf<NoteFilter>();
        expectTypeOf<QueryOf<ReturnType<typeof del<void, NoteFilter>>>>().toEqualTypeOf<NoteFilter>();
        expectTypeOf<QueryOf<ReturnType<typeof post<{ title: string }, string, { dryRun: boolean }>>>>().toEqualTypeOf<{ dryRun: boolean }>();
    });

    it('takes any object as its query when it declares none, as before queries were typed', () => {
        expectTypeOf<QueryOf<ReturnType<typeof get<string[]>>>>().toEqualTypeOf<object>();
        expectTypeOf<QueryOf<ReturnType<typeof post<{ title: string }>>>>().toEqualTypeOf<object>();
    });

    it('takes any object as its query when an app types it with its own Endpoint, as Learn does', () => {
        interface OwnEndpoint<Input = never, Output = void>{
            readonly method: 'GET';
            readonly path: string;
            readonly __io?: (input: Input) => Output;
        }

        expectTypeOf<QueryOf<OwnEndpoint<never, string[]>>>().toEqualTypeOf<object>();
    });

    it('is the same object at runtime, with or without a query', () => {
        expect(get<string[], NoteFilter>('/notes')).toEqual({ method: 'GET', path: '/notes' });
    });
});
