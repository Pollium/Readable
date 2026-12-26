import compress from '@fastify/compress';
import { FastifyInstance, FastifyReply } from 'fastify';

const COMPRESSIBLE = /^(application\/(json|xml|javascript)|text\/|image\/svg\+xml)/;

export const varyOn = (reply: FastifyReply, value: string) => {
    const vary = reply.getHeader('vary');
    reply.header('vary', vary === undefined ? value : `${String(vary)}, ${value}`);
};

export const registerCompression = async (app: FastifyInstance) => {
    // The plugin would also encode streams, holding back their chunks and dropping their length, and every
    // type mime-db calls compressible. x-no-compression is how it is told to leave an answer alone.
    app.addHook('onSend', async (request, reply, payload) => {
        const buffered = typeof payload === 'string' || Buffer.isBuffer(payload);
        const type = String(reply.getHeader('content-type') ?? '');

        if(!buffered || reply.hasHeader('content-encoding') || !COMPRESSIBLE.test(type)){
            request.raw.headers['x-no-compression'] = 'true';
        }

        return payload;
    });

    await app.register(compress, {
        encodings: ['br', 'gzip'],
        threshold: 1024,
        customTypes: COMPRESSIBLE,
        globalDecompression: false,
        // It would label a body that merely starts like gzip or deflate as encoded, without encoding it.
        detectAlreadyCompressed: false
    });
};
