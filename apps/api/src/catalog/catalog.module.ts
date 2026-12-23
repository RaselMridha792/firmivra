import { Module } from '@nestjs/common';
import { PortalInfoModule } from '../client-auth/portal-info.controller.js';
import { CatalogCategoriesService } from './catalog-categories.service.js';
import { CatalogPackagesService } from './catalog-packages.service.js';
import { CatalogPromotionsService } from './catalog-promotions.service.js';
import { CatalogServicesService } from './catalog-services.service.js';
import {
  CatalogCategoriesController,
  CatalogPackagesController,
  CatalogPromotionsController,
  CatalogServicesController,
  CatalogSummaryController,
} from './catalog.controller.js';
import { NotificationsModule } from '../notifications/notifications.controller.js';
import { InvoicesModule } from '../payments/invoices/invoices.module.js';
import {
  PackageCheckoutController,
  PackageTestCheckoutController,
} from './package-checkout.controller.js';
import { PackageCheckoutService } from './package-checkout.service.js';
import { PublicPackagesController } from './public-packages.controller.js';

/** The firm's Services & Pricing catalog (R55; contract in packages/types/src/services-pricing). */
@Module({
  // PortalInfoModule: SP-1's public package page finds the firm by its slug.
  // InvoicesModule: a real package order has an invoice with the firm's next number.
  // NotificationsModule: a real package order tells the firm (a bell item and an email).
  imports: [PortalInfoModule, InvoicesModule, NotificationsModule],
  controllers: [
    CatalogSummaryController,
    CatalogServicesController,
    CatalogCategoriesController,
    CatalogPackagesController,
    CatalogPromotionsController,
    PublicPackagesController,
    PackageCheckoutController,
    PackageTestCheckoutController,
  ],
  providers: [
    CatalogServicesService,
    CatalogCategoriesService,
    CatalogPackagesService,
    CatalogPromotionsService,
    PackageCheckoutService,
  ],
})
export class CatalogModule {}
