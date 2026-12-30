/** secret_example_award → secret_merch_example_award (private.secret_twin_key): the award for owning merch of a secret badge's artist. */
export const secretTwinKey = (key: string) => `secret_merch_${key.slice('secret_'.length)}`
