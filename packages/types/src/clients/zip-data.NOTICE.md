# ZIP code data: source and license

`zip-data.ts` is built from the GeoNames postal code files (US, PR, VI, GU, AS, MP, MH, FM and
PW), downloaded from <https://download.geonames.org/export/zip/> on 2026-12-26.

- Source: GeoNames, <https://www.geonames.org/>
- License: Creative Commons Attribution 4.0 International (CC BY 4.0),
  <https://creativecommons.org/licenses/by/4.0/>
- Changes: only each ZIP code, its place name and its state are kept, in a compact format.
  Military ZIP codes (APO, FPO) are left out because the source gives them no state.
- GeoNames gives the data "as is", with no warranty of accuracy, timeliness or completeness.

To rebuild it, follow the steps at the top of `packages/types/scripts/zip-data.mjs`.
