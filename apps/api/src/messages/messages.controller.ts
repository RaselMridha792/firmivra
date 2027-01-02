import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import type { z } from 'zod';
import {
  type ClientActivity,
  ClientId,
  type DownloadLink,
  CreateMessageThreadRequest,
  CreateMyMessageThreadRequest,
  type FirmUnreadCount,
  ListMessageThreadsQuery,
  ListMyMessagesQuery,
  type Message,
  type MessageThread,
  type MessageThreadDetail,
  MessageThreadId,
  type MessageThreadList,
  type MyMessage,
  type MyMessageThread,
  type MyMessageThreadDetail,
  type MyMessageThreadList,
  type ClientMessagePreference,
  SendFirmMessageRequest,
  SendMessageRequest,
  SetClientMessagePreferenceRequest,
  SetMessageThreadAssigneeRequest,
  type UnreadCount,
  UpdateMessageThreadRequest,
} from '@firmivra/types';
import { Access, CurrentAuth, CurrentTenant, FIRM_STAFF, Roles } from '../auth/decorators.js';
import type { ClientsActor } from '../clients/clients.service.js';
import { type AuthContext, legacyFirmRole, type TenantContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { MessagesActivityService } from './messages-activity.service.js';
import { MessagesService } from './messages.service.js';
import { OutboundFilesService } from './outbound-files.service.js';
import { PortalTabRoute, PortalTabsService } from '../client-portal/portal-tabs.js';

const clientPipe = new ZodValidationPipe(ClientId);
const idPipe = new ZodValidationPipe(MessageThreadId);
const sendPipe = new ZodValidationPipe(SendMessageRequest);
const firmSendPipe = new ZodValidationPipe(SendFirmMessageRequest);

export function actorOf(auth: AuthContext, tenant: TenantContext): ClientsActor {
  if (tenant.kind !== 'staff') throw new Error('firm routes are for firm members');
  return { userId: auth.userId, role: legacyFirmRole(tenant.role) };
}

/** The client's account from the session (TenantGuard), never from the URL. */
export function accountOf(tenant: TenantContext): string {
  if (tenant.kind !== 'client') throw new Error('portal routes are for client logins');
  return tenant.clientAccountId;
}

/** A client's threads (R20): Owner, Admin and Staff (Staff: their own clients). */
@Controller('business/clients/:id/message-threads')
@Access('MESSAGES')
@Roles(...FIRM_STAFF)
export class ClientMessageThreadsController {
  constructor(private readonly messages: MessagesService) {}

  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', clientPipe) clientId: string,
    @Query(new ZodValidationPipe(ListMessageThreadsQuery))
    q: z.output<typeof ListMessageThreadsQuery>,
  ): Promise<MessageThreadList> {
    return this.messages.listForClient(tenant.businessId, actorOf(auth, tenant), clientId, q);
  }

  @Post()
  create(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', clientPipe) clientId: string,
    @Body(new ZodValidationPipe(CreateMessageThreadRequest))
    body: z.output<typeof CreateMessageThreadRequest>,
  ): Promise<MessageThreadDetail> {
    return this.messages.create(tenant.businessId, actorOf(auth, tenant), clientId, body);
  }
}

/**
 * Tax Returns Review 2 (Messaging): a client's saved choices for the new-message email (Staff:
 * their own clients). The firm comes from TenantGuard; the client must be one the member reaches.
 */
@Controller('business/clients/:id/message-preference')
@Access('MESSAGES')
@Roles(...FIRM_STAFF)
export class ClientMessagePreferenceController {
  constructor(private readonly messages: MessagesService) {}

  @Get()
  get(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', clientPipe) clientId: string,
  ): Promise<ClientMessagePreference> {
    return this.messages.preference(tenant.businessId, actorOf(auth, tenant), clientId);
  }

  @Put()
  set(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', clientPipe) clientId: string,
    @Body(new ZodValidationPipe(SetClientMessagePreferenceRequest))
    body: z.output<typeof SetClientMessagePreferenceRequest>,
  ): Promise<ClientMessagePreference> {
    return this.messages.setPreference(tenant.businessId, actorOf(auth, tenant), clientId, body);
  }
}

/** The firm's inbox and one thread. The firm comes from TenantGuard. */
@Controller('business/message-threads')
@Access('MESSAGES')
@Roles(...FIRM_STAFF)
export class MessageThreadsController {
  constructor(
    private readonly messages: MessagesService,
    private readonly activity: MessagesActivityService,
  ) {}

  @Get()
  inbox(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListMessageThreadsQuery))
    q: z.output<typeof ListMessageThreadsQuery>,
  ): Promise<MessageThreadList> {
    return this.messages.inbox(tenant.businessId, actorOf(auth, tenant), q);
  }

  // Before ':id', so the literal path wins.
  @Get('unread-count')
  unreadCount(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<FirmUnreadCount> {
    return this.messages.firmUnreadCount(tenant.businessId, actorOf(auth, tenant));
  }

  @Get(':id')
  get(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<MessageThreadDetail> {
    return this.messages.get(tenant.businessId, actorOf(auth, tenant), id);
  }

  /** MSG-F18: the thread client's latest activity, in the modules the caller may view. */
  @Get(':id/activity')
  clientActivity(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<ClientActivity> {
    return this.activity.forThread(tenant, actorOf(auth, tenant), id);
  }

  @Patch(':id')
  update(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(UpdateMessageThreadRequest))
    body: z.output<typeof UpdateMessageThreadRequest>,
  ): Promise<MessageThread> {
    return this.messages.setReplies(
      tenant.businessId,
      actorOf(auth, tenant),
      id,
      body.repliesEnabled,
    );
  }

  @Post(':id/messages')
  send(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(firmSendPipe) body: z.output<typeof SendFirmMessageRequest>,
  ): Promise<Message> {
    return this.messages.send(
      tenant.businessId,
      actorOf(auth, tenant),
      id,
      body.body,
      body.documentIds,
      body.delivery,
      body.messageTemplateId,
    );
  }

  @Post(':id/read')
  @HttpCode(200)
  read(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<MessageThread> {
    return this.messages.markRead(tenant.businessId, actorOf(auth, tenant), id);
  }

  @Post(':id/unread')
  @HttpCode(200)
  unread(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<MessageThread> {
    return this.messages.markUnread(tenant.businessId, actorOf(auth, tenant), id);
  }

  /** MSG-F22: the conversation's owner (null: unassigned), by MSG-F16's Assign Staff rule. */
  @Put(':id/assignee')
  @Access('MESSAGES', 'EDIT')
  assign(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(SetMessageThreadAssigneeRequest))
    body: z.output<typeof SetMessageThreadAssigneeRequest>,
  ): Promise<MessageThread> {
    return this.messages.assign(tenant.businessId, actorOf(auth, tenant), id, body.userId);
  }

  /** MSG-F22: the caller's own internal alerts for it stop; messages still arrive. */
  @Post(':id/mute')
  @HttpCode(200)
  @Access('MESSAGES', 'VIEW')
  mute(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<MessageThread> {
    return this.messages.setMuted(tenant.businessId, actorOf(auth, tenant), id, true);
  }

  @Delete(':id/mute')
  @Access('MESSAGES', 'VIEW')
  unmute(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<MessageThread> {
    return this.messages.setMuted(tenant.businessId, actorOf(auth, tenant), id, false);
  }

  /** MSG-F22: out of the active inbox, its whole history kept. */
  @Post(':id/archive')
  @HttpCode(200)
  @Access('MESSAGES', 'EDIT')
  archive(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<MessageThread> {
    return this.messages.setArchived(tenant.businessId, actorOf(auth, tenant), id, true);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @Access('MESSAGES', 'EDIT')
  restore(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<MessageThread> {
    return this.messages.setArchived(tenant.businessId, actorOf(auth, tenant), id, false);
  }
}

/** The signed-in client's messages at one firm (portal); the client from the session. */
@Controller('portal/:firmSlug/me/messages')
@Roles('CLIENT')
@PortalTabRoute('MESSAGES')
export class MyMessagesController {
  constructor(
    private readonly messages: MessagesService,
    private readonly files: OutboundFilesService,
    private readonly tabs: PortalTabsService,
  ) {}

  @Get()
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListMyMessagesQuery)) q: z.output<typeof ListMyMessagesQuery>,
  ): Promise<MyMessageThreadList> {
    return this.messages.myList(tenant.businessId, accountOf(tenant), q);
  }

  @Post()
  async create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateMyMessageThreadRequest))
    body: z.output<typeof CreateMyMessageThreadRequest>,
  ): Promise<MyMessageThreadDetail> {
    // CP-4f: a new conversation only while the firm allows secure messages.
    await this.tabs.assertNewThreadsOpen(tenant.businessId);
    return this.messages.myCreate(tenant.businessId, accountOf(tenant), body);
  }

  @Get('unread-count')
  unreadCount(@CurrentTenant() tenant: TenantContext): Promise<UnreadCount> {
    return this.messages.myUnreadCount(tenant.businessId, accountOf(tenant));
  }

  /** MSG-F12: a file the firm's New Message sent to this client, through their portal. */
  @Get('files/:fileId/download')
  fileDownload(
    @CurrentTenant() tenant: TenantContext,
    @Param('fileId', idPipe) fileId: string,
  ): Promise<DownloadLink> {
    return this.files.portalDownload(tenant.businessId, accountOf(tenant), fileId);
  }

  @Get(':id')
  get(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<MyMessageThreadDetail> {
    return this.messages.myGet(tenant.businessId, accountOf(tenant), id);
  }

  @Post(':id/messages')
  reply(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(sendPipe) body: z.output<typeof SendMessageRequest>,
  ): Promise<MyMessage> {
    return this.messages.myReply(
      tenant.businessId,
      accountOf(tenant),
      id,
      body.body,
      body.documentIds ?? [],
    );
  }

  @Post(':id/read')
  @HttpCode(200)
  read(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<MyMessageThread> {
    return this.messages.myMark(tenant.businessId, accountOf(tenant), id, true);
  }

  @Post(':id/unread')
  @HttpCode(200)
  unread(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<MyMessageThread> {
    return this.messages.myMark(tenant.businessId, accountOf(tenant), id, false);
  }
}
