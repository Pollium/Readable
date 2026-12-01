import 'reflect-metadata';
import Application from '../lib/app/Application';
import { ModuleDiscovery } from '../lib/app/discovery';
import { readableConfig } from '../lib/app/config';
import { broadcast } from '../lib/events/Broadcast';
import { eventBus } from '../lib/events/EventBus';
import { afterEach, describe, expect, it, vi } from 'vitest';

// No configure() in this file: an Application built without readable() works on its own defaults.
const built: Application[] = [];

const application = async (name?: string): Promise<Application> => {
    const made = new Application({
        name,
        port: 0,
        corsOrigins: [],
        log: { level: 'silent', pretty: false },
        discover: async () => ModuleDiscovery.merge([])
    });
    built.push(made);
    const app = await made.build({ queues: false });
    app.get('/limited', { config: { rateLimit: { max: 1, timeWindow: 60_000 } } }, async () => ({ ok: true }));
    return made;
};

afterEach(async () => {
    await Promise.all(built.splice(0).map((made) => made.stop()));
    vi.restoreAllMocks();
});

describe('an Application built without readable()', () => {
    it('boots without configure(), with no secret, Redis or storage, under the name it is given', async () => {
        await application('volt-cluster-daemon');

        expect(readableConfig()).toEqual({ name: 'volt-cluster-daemon', jwtSecret: null, redis: null, storage: null });
    });

    it('leaves what the process shares open until the last app stops', async () => {
        const closingBus = vi.spyOn(eventBus, 'close');
        const closingBroadcast = vi.spyOn(broadcast, 'close');
        const first = await application();
        const second = await application();
        built.splice(0);

        await first.stop();
        expect(closingBus).not.toHaveBeenCalled();
        expect(closingBroadcast).not.toHaveBeenCalled();

        await second.stop();
        expect(closingBus).toHaveBeenCalledOnce();
        expect(closingBroadcast).toHaveBeenCalledOnce();
    });
});
