import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { Database, TxClient } from '@firmivra/db';
import {
  type BookkeepingWorkflowStarted,
  type StartBookkeepingWorkflowRequest,
  workflowPeriodEnd,
} from '@firmivra/types';
import type { z } from 'zod';
import type { TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import { PermissionGrantsService } from '../roles/permission-grants.service.js';
import { TaskWriteService } from '../tasks/task-write.service.js';
import { recordTemplateUse } from '../templates/template-use.js';
import { visibleTo } from '../templates/templates.common.js';
import { BookkeepingPeriodsService } from './bookkeeping-periods.service.js';
import { addActivity, type BookkeepingActor, lockProfile } from './bookkeeping.mappers.js';
import { errors, inFirm } from './bookkeeping.shared.js';

type StartBody = z.output<typeof StartBookkeepingWorkflowRequest>;

const TASK_TITLE = {
  ONBOARDING: 'Bookkeeping onboarding',
  CLEANUP: 'Bookkeeping cleanup',
} as const;

/**
 * Templates Review 3 M11: starts a client's bookkeeping work from an active Bookkeeping template
 * with the steps staff reviewed. A close is a reporting period with those steps as its close
 * checklist; onboarding and cleanup are an internal task with them as its checklist. Nothing is
 * sent to the client and the template is only read; its use is recorded with the work it made.
 */
@Injectable()
export class BookkeepingWorkflowsService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly periods: BookkeepingPeriodsService,
    private readonly tasks: TaskWriteService,
    private readonly grants: PermissionGrantsService,
  ) {}

  async start(
    tenant: TenantContext,
    actor: BookkeepingActor,
    id: string,
    body: StartBody,
  ): Promise<BookkeepingWorkflowStarted> {
    const { businessId } = tenant;
    // The route's own check is Bookkeeping's; a template and a task have their own cells.
    await this.need(tenant, 'TEMPLATES', 'VIEW');
    const work = { workflow: body.workflow };
    if (body.workflow === 'MONTHLY_CLOSE' || body.workflow === 'QUARTERLY_CLOSE') {
      const period = await this.periods.create(
        businessId,
        actor,
        id,
        {
          kind: body.workflow === 'MONTHLY_CLOSE' ? 'MONTH' : 'QUARTER',
          periodStart: body.periodStart,
          periodEnd: workflowPeriodEnd(body.workflow, body.periodStart),
        },
        {
          steps: body.steps,
          after: (tx, periodId) =>
            this.used(tx, businessId, actor, body.templateId, 'bookkeeping_period', periodId),
        },
      );
      return { ...work, kind: 'PERIOD', id: period.id };
    }
    await this.need(tenant, 'TASKS', 'CREATE');
    const profile = await inFirm(this.database, businessId, (tx) =>
      lockProfile(tx, businessId, actor, id),
    );
    const title = TASK_TITLE[body.workflow];
    const task = await this.tasks.create(
      businessId,
      actor,
      {
        clientId: profile.engagement.clientId,
        engagementId: profile.engagementId,
        title,
        clientVisible: false,
        checklist: body.steps.map((label) => ({ label, required: false })),
        ...(body.dueOn ? { dueOn: body.dueOn } : {}),
        ...(body.idempotencyKey ? { idempotencyKey: body.idempotencyKey } : {}),
      },
      async (tx, taskId) => {
        await this.used(tx, businessId, actor, body.templateId, 'task', taskId);
        await addActivity(
          tx,
          businessId,
          profile.engagementId,
          actor.userId,
          'NOTE',
          `${title} started`,
          { taskId },
        );
      },
    );
    return { ...work, kind: 'TASK', id: task.id };
  }

  private async need(
    tenant: TenantContext,
    module: 'TEMPLATES' | 'TASKS',
    capability: 'VIEW' | 'CREATE',
  ): Promise<void> {
    if (!(await this.grants.canTenant(tenant, module, capability))) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'This action is not permitted',
      });
    }
  }

  /** The template, checked as it is used (404 unseen, 409 not usable here), and its use recorded. */
  private async used(
    tx: TxClient,
    businessId: string,
    actor: BookkeepingActor,
    templateId: string,
    entityType: 'bookkeeping_period' | 'task',
    entityId: string,
  ): Promise<void> {
    const t = await tx.messageTemplate.findFirst({
      where: { businessId, id: templateId, ...visibleTo(actor) },
      select: { kind: true, status: true, archivedAt: true, version: true },
    });
    if (!t) throw errors.notFound();
    if (t.kind !== 'BOOKKEEPING' || t.status !== 'ACTIVE' || t.archivedAt) {
      throw errors.templateNotAllowed();
    }
    await recordTemplateUse(tx, {
      businessId,
      templateId,
      version: t.version,
      purpose: 'WORKFLOW',
      entityType,
      entityId,
      usedByUserId: actor.userId,
    });
  }
}
