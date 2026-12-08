export function slotToDayIndex(slot: number): number {
  return Math.floor(slot / 24);
}

export function slotToHourOfDay(slot: number): number {
  return ((slot % 24) + 24) % 24;
}

export function formatSlotShort(slot: number): string {
  const day = slotToDayIndex(slot) + 1;
  const hour = slotToHourOfDay(slot);
  return `D${day} ${String(hour).padStart(2, '0')}:00`;
}

export function formatSlotRange(startSlot: number, endSlot: number): string {
  return `${formatSlotShort(startSlot)} – ${formatSlotShort(endSlot)}`;
}

export function isSlotInWorkWindow(
  slot: number,
  windowStartHour: number,
  windowEndHour: number
): boolean {
  const hour = slotToHourOfDay(slot);
  return hour >= windowStartHour && hour < windowEndHour;
}

export function isOffPeakSlot(slot: number): boolean {
  const hour = slotToHourOfDay(slot);
  return hour < 7 || hour >= 17;
}
