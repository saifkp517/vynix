import type { GatewayMetadata } from '@nestjs/websockets';

import { corsOrigins } from '../../cors-origins';
import { PING_INTERVAL_MS, PING_TIMEOUT_MS } from '../visits/visits.constants';

/** For all gateways: they share one socket.io server, made with the options of whichever Nest sets up first. */
export const gatewayOptions: GatewayMetadata = {
    cors: { origin: corsOrigins, credentials: true },
    pingInterval: PING_INTERVAL_MS,
    pingTimeout: PING_TIMEOUT_MS,
};
