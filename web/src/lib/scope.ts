// Every group has its own institutions (and everything else). Kept as one filter so institution queries read the same
// everywhere: the institutions of this group.
export const instOf = (programId: string) => ({ programId });
