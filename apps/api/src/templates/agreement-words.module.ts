import { Global, Module } from '@nestjs/common';
import { AGREEMENT_WORDS } from '../esign/templates/template-use.service.js';
import { TemplatesModule } from './templates.module.js';
import { TemplatesService } from './templates.service.js';

/**
 * Templates M09: an approved Engagement Agreement's words for a Firm Sign request made from its
 * linked Firm Sign template. Global so that EsignModule takes the optional token without
 * importing all of Templates (EsignModule also stands alone in its own tests, without it).
 */
@Global()
@Module({
  imports: [TemplatesModule],
  providers: [{ provide: AGREEMENT_WORDS, useExisting: TemplatesService }],
  exports: [AGREEMENT_WORDS],
})
export class AgreementWordsModule {}
