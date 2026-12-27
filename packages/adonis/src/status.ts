/** The status that Adonis answers an error with, when it says one. */
export const statusOf = (error: unknown) => (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number' ? error.status : undefined)
