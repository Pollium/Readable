import { readableConfig } from '../lib/app/vite';
import { build, Rolldown } from 'vite';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, 'fixtures/web-build');

const bundle = async (): Promise<string> => {
    const [output] = await build({
        ...readableConfig({
            root,
            logLevel: 'silent',
            build: {
                write: false,
                lib: { entry: join(root, 'src/form.ts'), formats: ['es'], fileName: 'form' },
                rolldownOptions: { external: [/^typia/] }
            }
        }, { root }),
        configFile: false
    }) as Rolldown.RolldownOutput[];

    return output.output.map((chunk) => (chunk.type === 'chunk' ? chunk.code : '')).join('\n');
};

describe('vite build with readableConfig', () => {
    it('builds a validator from the type as it is now, though the file that validates did not change', async () => {
        const note = join(root, 'src/note.ts');
        const original = await readFile(note, 'utf8');

        try{
            const before = await bundle();
            expect(before).toContain('title');
            expect(before).not.toContain('rebuiltMarker');

            await writeFile(note, original.replace('    title: string;\n', '    title: string;\n    rebuiltMarker: string;\n'));
            expect(await bundle()).toContain('rebuiltMarker');
        }finally{
            await writeFile(note, original);
        }
    }, 120_000);
});
