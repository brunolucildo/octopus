export function normalizeName(name: string): string {
  return name.trim();
}

export function normalizeDescription(description: string | null | undefined): string | null | undefined {
  if (description === undefined) return undefined;
  if (description === null) return null;
  const trimmed = description.trim();
  return trimmed;
}

export function normalizeInstructions(instructions: string): string {
  return instructions.trim();
}

export function normalizeModel(model: string): string {
  return model.trim();
}
