// How long after its n-th failure in a row a room asks by itself again for a page (#442 D5): 3, 6, 12 … seconds, a minute at most.
export const pageRetryWait = (failures: number): number => Math.min(60000, 3000 * 2 ** Math.min(failures - 1, 10))
