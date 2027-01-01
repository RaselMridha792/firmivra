/**
 * Templates M03: which of the firm's Appointment templates are suggested first for each action,
 * by name (the starters are named for what they are about). The others still follow.
 */
export const isCancelWords = (name: string) => /cancel/i.test(name);
export const isNoShowWords = (name: string) => /no.?show|missed/i.test(name);
export const isChangeWords = (name: string) => /reschedul|changed|moved/i.test(name);
export const isReminderWords = (name: string) => /remind/i.test(name);
/** Templates M14: a meeting's agenda or what to prepare (Client Instructions). */
export const isAgendaWords = (name: string) => /agenda|prepar/i.test(name);
