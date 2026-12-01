import {
    RuntimeError,
    defineErrors,
    RequestErrors,
    RequestProtocolErrors,
    ServerErrors,
    AuthErrors,
    GatewayErrors,
    RateLimitErrors,
    DatabaseErrors
} from '@pollium/readable-contracts/errors';

export { RuntimeError, defineErrors };

export class ValidationError extends RuntimeError{
    constructor(
        readonly errors: Record<string, string>, 
        template: RuntimeError = RequestError.ValidationFailed()
    ){
        super(template.message, template.statusCode);
    }
}

// A wait for SQLite's one connection while one holder kept it for connectionWaitMs. It is a programming
// error rather than an answer, so it is no RuntimeError: it is logged and answered 500 Server::Internal.
export class ConnectionWaitError extends Error{
    name = 'ConnectionWaitError';

    constructor(readonly waitMs: number){
        super(
            `Waited ${waitMs} ms for SQLite's connection while one transaction kept it. Most likely the call was `
            + 'made inside that transaction, outside its own manager (through the root manager or a model\'s own '
            + 'method where AsyncLocalStorage lost the transaction, in a TypeORM listener or subscriber, or inside '
            + 'a query runner\'s own transaction), and so waited for itself: query through the manager the '
            + 'transaction hands you.'
        );
    }
}

export const RequestError = defineErrors(RequestErrors);
export const RequestProtocolError = defineErrors(RequestProtocolErrors);
export const ServerError = defineErrors(ServerErrors);
export const AuthError = defineErrors(AuthErrors);
export const GatewayError = defineErrors(GatewayErrors);
export const RateLimitError = defineErrors(RateLimitErrors);
export const DatabaseError = defineErrors(DatabaseErrors);

export const EventError = defineErrors({
    domain: 'Events',
    causes: {
        UndefinedGroup: 500
    }
});

export const ConfigError = defineErrors({
    domain: 'Config',
    causes: {
        MissingEnv: 500,
        MissingPlugin: 500,
        InvalidEnv: 500,
        InvalidEncryptionKey: 500
    }
});

export const CryptoError = defineErrors({
    domain: 'Crypto',
    causes: {
        EncryptFailed: 400,
        DecryptFailed: 500
    }
});

export const SchemaError = defineErrors({
    domain: 'Schema',
    causes: {
        PendingMigrations: 500,
        Irreversible: 500
    }
});
