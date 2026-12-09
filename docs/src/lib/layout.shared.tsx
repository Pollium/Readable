import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';

export const repository = 'https://github.com/Pollium/Readable';

export const baseOptions = (): BaseLayoutProps => ({
    nav: { title: 'Readable' },
    githubUrl: repository
});
