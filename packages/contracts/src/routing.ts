export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS' | 'HEAD';

// An endpoint that declares no query takes any object as its query, as before queries were typed.
export interface Endpoint<Input = never, Output = void, Query extends object = object>{
    readonly method: HttpMethod;
    readonly path: string;
    readonly __io?: (input: Input) => Output;
    readonly __query?: Query;
}

export const get = <Output, Query extends object = object>(path: string): Endpoint<never, Output, Query> => ({ method: 'GET', path });
export const post = <Input, Output = void, Query extends object = object>(path: string): Endpoint<Input, Output, Query> => ({ method: 'POST', path });
export const patch = <Input, Output = void, Query extends object = object>(path: string): Endpoint<Input, Output, Query> => ({ method: 'PATCH', path });
export const put = <Input, Output = void, Query extends object = object>(path: string): Endpoint<Input, Output, Query> => ({ method: 'PUT', path });
export const del = <Output = void, Query extends object = object>(path: string): Endpoint<never, Output, Query> => ({ method: 'DELETE', path });

export type InputOf<E> = E extends Endpoint<infer Input, unknown> ? Input : never;
export type OutputOf<E> = E extends Endpoint<never, infer Output> ? Output : never;
export type QueryOf<E> = E extends Endpoint<never, unknown, infer Query> ? Query : object;
