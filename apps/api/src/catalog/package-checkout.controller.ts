import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import {
  PackageCheckoutRequest,
  type PackageCheckoutQuote,
  type PackageOrder,
  PackageOrderId,
  type PackageOrderList,
  PackageOrderListQuery,
  type PackageOrderSummary,
  PlacePackageOrderRequest,
  PlaceTestOrderRequest,
  ServicePackageId,
  TestCheckoutRequest,
} from '@firmivra/types';
import {
  Access,
  CurrentAuth,
  CurrentTenant,
  FIRM_MANAGERS,
  FIRM_STAFF,
  Roles,
} from '../auth/decorators.js';
import type { AuthContext, TenantContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { PackageCheckoutService } from './package-checkout.service.js';

const pipe = <S extends z.ZodType>(schema: S) => new ZodValidationPipe(schema);
const packageId = pipe(ServicePackageId);

function portalLogin(tenant: TenantContext) {
  if (tenant.kind !== 'client') throw new Error('portal routes are for clients');
  return tenant;
}

/**
 * Services & Pricing Review 3 (R3/R10, R13): the signed-in client's checkout of one of the firm's
 * LIVE packages. The firm comes from the slug and the client from the session (TenantGuard), never
 * from the URL or the body; prices come from the catalog, never from the request.
 */
@Controller('portal/:firmSlug/me')
@Roles('CLIENT')
export class PackageCheckoutController {
  constructor(private readonly checkout: PackageCheckoutService) {}

  /** The totals for a choice. Saves nothing; a code that does not apply is named (R13). */
  @Post('packages/:id/checkout/quote')
  @HttpCode(200)
  quote(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', packageId) id: string,
    @Body(pipe(PackageCheckoutRequest)) body: z.output<typeof PackageCheckoutRequest>,
  ): Promise<PackageCheckoutQuote> {
    const me = portalLogin(tenant);
    return this.checkout.quoteForClient(me.businessId, me.clientAccountId, id, body);
  }

  /** One order per idempotency key; a $0 order completes here with no card. */
  @Post('packages/:id/orders')
  @HttpCode(200)
  place(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', packageId) id: string,
    @Body(pipe(PlacePackageOrderRequest)) body: z.output<typeof PlacePackageOrderRequest>,
  ): Promise<PackageOrder> {
    const me = portalLogin(tenant);
    return this.checkout.placeForClient(
      me.businessId,
      { clientAccountId: me.clientAccountId, userId: auth.userId },
      id,
      body,
    );
  }

  @Get('package-orders/:orderId')
  order(
    @CurrentTenant() tenant: TenantContext,
    @Param('orderId', pipe(PackageOrderId)) orderId: string,
  ): Promise<PackageOrder> {
    const me = portalLogin(tenant);
    return this.checkout.orderForClient(me.businessId, me.clientAccountId, orderId);
  }
}

/**
 * R9: the firm's labeled test checkout of a package. A test order is a record only: no invoice,
 * no charge, no notice to the client and no promotion use, and it is counted apart from real
 * orders. Owner and Admin place one; everyone with the catalog's view reads the counts.
 */
@Controller('business/catalog/packages')
@Access('SERVICES_PRICING')
@Roles(...FIRM_STAFF)
export class PackageTestCheckoutController {
  constructor(private readonly checkout: PackageCheckoutService) {}

  @Post(':id/test-checkout/quote')
  @HttpCode(200)
  @Roles(...FIRM_MANAGERS)
  quote(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', packageId) id: string,
    @Body(pipe(TestCheckoutRequest)) body: z.output<typeof TestCheckoutRequest>,
  ): Promise<PackageCheckoutQuote> {
    return this.checkout.quoteForTest(tenant.businessId, id, body);
  }

  @Post(':id/test-orders')
  @HttpCode(200)
  @Roles(...FIRM_MANAGERS)
  place(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', packageId) id: string,
    @Body(pipe(PlaceTestOrderRequest)) body: z.output<typeof PlaceTestOrderRequest>,
  ): Promise<PackageOrder> {
    return this.checkout.placeTest(tenant.businessId, auth.userId, id, body);
  }

  /** The package's orders of one kind: sales, or test orders under their own filter. */
  @Get(':id/orders')
  orders(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', packageId) id: string,
    @Query(pipe(PackageOrderListQuery)) query: z.output<typeof PackageOrderListQuery>,
  ): Promise<PackageOrderList> {
    return this.checkout.orders(tenant.businessId, id, query.kind);
  }

  @Get(':id/orders/summary')
  summary(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', packageId) id: string,
  ): Promise<PackageOrderSummary> {
    return this.checkout.summary(tenant.businessId, id);
  }
}
