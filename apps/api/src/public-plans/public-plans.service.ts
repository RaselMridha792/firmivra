import { Inject, Injectable } from '@nestjs/common';
import { type Database } from '@firmivra/db';
import type { PublicPlan, PublicPlanList } from '@firmivra/types';
import { DATABASE } from '../database/database.module.js';

/**
 * The public website's Packages & Pricing (FIR-70 H05): the active plans as a signed-out visitor
 * sees them. Read only, in platform scope (RLS: platform_plans_public_read lets that scope see
 * active plans and their feature lines only). Never returns firms, subscriptions or counts.
 */
@Injectable()
export class PublicPlansService {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async list(): Promise<PublicPlanList> {
    const plans = await this.database.forPlatform().platformPlan.findMany({
      where: { isActive: true },
      orderBy: [{ displayOrder: 'asc' }, { basePriceCents: 'asc' }],
      select: {
        code: true,
        name: true,
        basePriceCents: true,
        billingCycle: true,
        includedSeats: true,
        maxSeats: true,
        overagePriceCentsPerSeat: true,
        includedLocations: true,
        // Feature lines keep the order they were saved in (Edit Plan steps createdAt per line).
        features: { select: { label: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
    return {
      items: plans.map((p): PublicPlan => ({
        code: p.code,
        name: p.name,
        priceCents: p.basePriceCents,
        billingCycle: p.billingCycle,
        includedSeats: p.includedSeats,
        maxSeats: p.maxSeats,
        seatPriceCents: p.overagePriceCentsPerSeat,
        includedLocations: p.includedLocations,
        features: p.features.map((f) => f.label),
      })),
    };
  }
}
