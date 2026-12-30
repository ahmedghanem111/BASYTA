import { Module } from '@nestjs/common';
import { ConnectionRegistryService } from './connection-registry.service';
import { RealtimeLocationBroadcaster } from './realtime-location.broadcaster';
import { RealtimeOutboxPublisher } from './realtime-outbox.publisher';
import { RealtimeGateway } from './realtime.gateway';
import { RoomAuthorizerService } from './room-authorizer.service';
import { WsAuthService } from './ws-auth.service';

@Module({
  providers: [
    ConnectionRegistryService,
    WsAuthService,
    RoomAuthorizerService,
    RealtimeGateway,
    RealtimeOutboxPublisher,
    RealtimeLocationBroadcaster,
  ],
  exports: [
    ConnectionRegistryService,
    WsAuthService,
    RoomAuthorizerService,
    RealtimeGateway,
    RealtimeOutboxPublisher,
    RealtimeLocationBroadcaster,
  ],
})
export class RealtimeModule {}
