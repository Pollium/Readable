import { call } from '../lib/http/call';
import { fetchQuery, prefetch, useQuery } from '../lib/query/useQuery';
import { useQueries } from '../lib/query/useQueries';
import { usePages } from '../lib/query/usePages';
import { useMutation } from '../lib/query/useMutation';
import { fakeApi } from './support/fake-api';
import { noteRoutes } from './support/notes';
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, expectTypeOf, it } from 'vitest';

const path = { notebookId: 'nb1' };

describe('a typed query', () => {
    it('checks the keys and values of a query on every call', () => {
        const typed = () => {
            void call(noteRoutes.filtered, { path, query: { status: 'open', minScore: 2 } });
            // @ts-expect-error a status is open or archived
            void call(noteRoutes.filtered, { path, query: { status: 'closed' } });
            // @ts-expect-error the query has no owner
            void call(noteRoutes.filtered, { path, query: { owner: 'u1' } });
            // @ts-expect-error a score is a number
            useQuery(noteRoutes.filtered, { path, query: { minScore: '2' } });
            // @ts-expect-error the query has no owner
            useQueries(noteRoutes.filtered, [{ path, query: { owner: 'u1' } }]);
            // @ts-expect-error the query has no owner
            void fetchQuery(noteRoutes.filtered, { path, query: { owner: 'u1' } });
            // @ts-expect-error the query has no owner
            void prefetch(noteRoutes.filtered, { path, query: { owner: 'u1' } });
            // @ts-expect-error force is a boolean
            void useMutation(noteRoutes.purge).run({ path: { ...path, noteId: 'n1' }, query: { force: 1 } });
            void call(noteRoutes.list, { path, query: { anything: [1, 2] } });
            // @ts-expect-error a query is an object
            void call(noteRoutes.list, { path, query: 'a=1' });
        };

        expect(typed).toBeTypeOf('function');
    });

    it('must be given when it has a required key', () => {
        const typed = () => {
            // @ts-expect-error the members are read by role
            void call(noteRoutes.byRole, { path: { teamId: 't1' } });
            void call(noteRoutes.byRole, { path: { teamId: 't1' }, query: { role: 'owner' } });
            // @ts-expect-error the members are read by role
            useQuery(noteRoutes.byRole);
            // @ts-expect-error the members are read by role
            useQuery(noteRoutes.byRole, { path: { teamId: 't1' } });
            useQuery(noteRoutes.byRole, null);
            // @ts-expect-error the members are read by role
            void fetchQuery(noteRoutes.byRole);
            // @ts-expect-error the members are read by role
            void prefetch(noteRoutes.byRole);
            // @ts-expect-error the import says whether it is a dry run
            void call(noteRoutes.importNotes, { path, body: [] });
            void call(noteRoutes.importNotes, { path, body: [], query: { dryRun: true } });
            useQuery(noteRoutes.filtered);
        };

        expect(typed).toBeTypeOf('function');
    });

    it('keeps select typed beside a query', () => {
        const typed = () => {
            const count = useQuery(noteRoutes.byRole, { path: { teamId: 't1' }, query: { role: 'member' } }, { select: (members) => members.length });
            expectTypeOf(count.data).toEqualTypeOf<number | null>();
        };

        expect(typed).toBeTypeOf('function');
    });

    it('leaves limit and offset to usePages', () => {
        const typed = () => {
            usePages(noteRoutes.sortedFeed, { path, query: { sort: 'title' } });
            // @ts-expect-error usePages sets the limit
            usePages(noteRoutes.sortedFeed, { path, query: { limit: 10 } });
            // @ts-expect-error a feed is sorted by title or created
            usePages(noteRoutes.sortedFeed, { path, query: { sort: 'score' } });
        };

        expect(typed).toBeTypeOf('function');
    });

    it('is sent as the search of the url', async () => {
        const api = fakeApi();
        api.on('GET', '/notebooks/nb1/filtered', { body: { data: [] } });

        const { result } = renderHook(() => useQuery(noteRoutes.filtered, { path, query: { status: 'open', minScore: 2 } }));

        await waitFor(() => expect(result.current.data).toEqual([]));
        expect(api.sent[0].url.search).toBe('?minScore=2&status=open');
    });
});
