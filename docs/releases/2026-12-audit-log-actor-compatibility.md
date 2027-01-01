# Audit log actor compatibility

The audit log API now returns `SIGNER` and `VISITOR` actor kinds for Firm Sign activity. Older web bundles do not recognize these values and can fail to parse audit log responses. Deploy the matching web update with the API change, and refresh any already-open Firmivra session before using the audit log.
