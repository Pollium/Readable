import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';

export const repository = 'https://github.com/Pollium/Readable';

export const baseOptions = (): BaseLayoutProps => ({
    nav: { title: 'Readable' },
    links: [{ text: 'npm', url: 'https://www.npmjs.com/package/@pollium/readable', external: true }],
    githubUrl: repository
});
