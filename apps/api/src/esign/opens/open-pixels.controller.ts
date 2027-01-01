import { Controller, Get, Header, Inject, Param, Query, StreamableFile } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../auth/decorators.js';
import { EsignOpenPixels } from './open-pixels.service.js';

/** A transparent 1x1 GIF. */
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

/**
 * FS-014: the email open pixel (open-pixels.service.ts). Public, like the signer pages; always the
 * same image, whatever happened, so it tells the caller nothing.
 */
@Controller('portal/:firmSlug/sign')
@Public()
export class EsignOpenPixelsController {
  constructor(@Inject(EsignOpenPixels) private readonly pixels: EsignOpenPixels) {}

  @Get('opened/:emailId')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Header('Content-Type', 'image/gif')
  @Header('Cache-Control', 'no-store, private')
  async opened(
    @Param('firmSlug') slug: string,
    @Param('emailId') emailId: string,
    @Query('s') sig: string | undefined,
  ): Promise<StreamableFile> {
    await this.pixels.opened(slug, emailId, sig).catch(() => undefined);
    return new StreamableFile(GIF);
  }
}
