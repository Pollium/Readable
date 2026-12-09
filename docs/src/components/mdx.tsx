import defaultMdxComponents from 'fumadocs-ui/mdx';
import { Mermaid as MermaidBase } from 'fumadocs-mermaid/ui';
import { Step, Steps } from 'fumadocs-ui/components/steps';
import { File, Files, Folder } from 'fumadocs-ui/components/files';
import { Tab, Tabs } from 'fumadocs-ui/components/tabs';
import { Accordion, Accordions } from 'fumadocs-ui/components/accordion';
import type { ComponentProps } from 'react';
import type { MDXComponents } from 'mdx/types';

const transparent = JSON.stringify({
    config: JSON.stringify({
        themeVariables: { background: 'transparent', clusterBkg: 'transparent', clusterBorder: 'transparent' }
    })
});

const Mermaid = (props: ComponentProps<typeof MermaidBase>) => <MermaidBase {...props} config={props.config ?? transparent} />;

export const getMDXComponents = (components?: MDXComponents) => ({
    ...defaultMdxComponents,
    Accordion,
    Accordions,
    File,
    Files,
    Folder,
    Mermaid,
    Step,
    Steps,
    Tab,
    Tabs,
    ...components
}) satisfies MDXComponents;

export const useMDXComponents = getMDXComponents;

declare global{
    type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
