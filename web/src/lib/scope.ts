// Institutions belong to a system and are shared by its groups. A group (program) finds its institutions through its
// system, so every institution query in a group goes through these filters instead of "programId".
export const instOf = (programId: string) => ({ system: { programs: { some: { id: programId } } } });
