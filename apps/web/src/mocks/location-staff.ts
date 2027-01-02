/** Who works at each mock location, shared with the staff mock's location filter (LOC-OV-24). */
let read: () => readonly { id: string; staffUserIds: readonly string[] }[] = () => [];
export const shareLocationStaff = (rows: typeof read) => {
  read = rows;
};
export const worksAt = (locationId: string, userId: string): boolean =>
  !!read()
    .find((r) => r.id === locationId)
    ?.staffUserIds.includes(userId);
