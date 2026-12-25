// The billing words of the import contract (lib/show-import/contract.ts) and what they are stored as. On their own, because the Add show
// form shares the duplicate rule (lib/show-import/review.ts) and must not bring the contract's validation library to the browser.
export const BILLINGS = ['headliner', 'support', 'local'] as const
export type Billing = (typeof BILLINGS)[number]
/** Contract billing to the lineup position the application stores. */
export const BILLING_POSITION = { headliner: 'Headliner', support: 'Support', local: 'Local' } as const
