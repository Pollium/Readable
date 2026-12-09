import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';

export const repository = 'https://github.com/Pollium/Readable';

export const baseOptions = (): BaseLayoutProps => ({
    nav: { title: 'Readable' },
    links: [
        { text: 'Leave it to your LLM', url: '/docs/llm' },
        { text: 'npm', url: 'https://www.npmjs.com/package/@pollium/readable', external: true }
    ],
    githubUrl: repository
});
