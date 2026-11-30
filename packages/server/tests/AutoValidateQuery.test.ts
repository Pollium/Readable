import { autoValidateQuery } from '../lib/http/auto-validate-query';
import { describe, expect, it } from 'vitest';

const controller = '/app/src/modules/notes/controllers/Note.ts';

const transformed = (code: string, id = controller): string | undefined => autoValidateQuery().transform(code, id)?.code;

const query = ['@Que', 'ry()'].join('');

describe('autoValidateQuery', () => {
    it('decodes a query against its named type', () => {
        expect(transformed(`list(${query} query: NoteSearch, @Body() input: X){}`))
            .toContain('typia.http.createValidateQuery<NoteSearch>()) query: NoteSearch,');
    });

    it('leaves a generic or inline type the raw query', () => {
        expect(transformed(`list(${query} query: Record<string, string | undefined>){}`)).toBeUndefined();
        expect(transformed(`list(${query} query: { a?: string }){}`)).toBeUndefined();
        expect(transformed(`list(${query} query: object){}`)).toBeUndefined();
    });

    it('rewrites only controllers', () => {
        expect(transformed(`list(${query} query: NoteSearch){}`, '/app/src/modules/notes/services/Note.ts')).toBeUndefined();
    });

    it('imports typia once', () => {
        const out = transformed([`import typia from 'typia';`, `list(${query} query: NoteSearch){}`].join('\n'));

        expect(out?.match(/^import typia/gm)).toHaveLength(1);
        expect(transformed(`list(${query} query: NoteSearch){}`)).toMatch(/^import typia from 'typia';$/m);
    });
});
