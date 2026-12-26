import typia from '@typia/unplugin/vite';
import { autoValidateBody } from '../http/auto-validate-body';
import { autoValidateQuery } from '../http/auto-validate-query';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { mergeConfig, UserConfig } from 'vite';

// Vitest reads `test`; Readable fills it without importing Vitest, so an API with no tests needs none.
export type ReadableUserConfig = UserConfig & {
    test?: Record<string, unknown>;
};

export const readableConfig = (overrides: ReadableUserConfig = {}, root = process.cwd()): ReadableUserConfig => {
    const setup = join(root, 'tests/setup.ts');

    return mergeConfig<ReadableUserConfig, ReadableUserConfig>({
        plugins: [
            autoValidateBody(),
            autoValidateQuery(),
            // No cache: it is keyed by each file's own text, so a controller whose contract type changed
            // kept the validator of the old type.
            typia({ tsconfig: join(root, 'tsconfig.json'), cache: false })
        ],
        resolve: {
            alias: {
                '@': join(root, 'src'),
                '@tests': join(root, 'tests')
            }
        },
        // `vite build` makes dist/server.js from src/server.ts, for Node. Dependencies stay imports Node
        // resolves from node_modules; readable is bundled, since a workspace links it as TypeScript.
        build: {
            ssr: join(root, 'src/server.ts'),
            outDir: join(root, 'dist'),
            target: 'node22',
            // Decorator metadata names a parameter's type, and a transform that sees one file at a time
            // keeps the import of an interface for it. Vitest reads that import as undefined; the
            // bundler would refuse it, so it reads it the same way.
            rollupOptions: { shimMissingExports: true }
        },
        ssr: { noExternal: ['@pollium/readable'] },
        test: {
            include: ['src/**/*.test.ts'],
            setupFiles: existsSync(setup) ? [setup] : [],
            hookTimeout: 60_000,
            server: { deps: { inline: ['@pollium/readable'] } }
        }
    }, overrides) as ReadableUserConfig;
};
