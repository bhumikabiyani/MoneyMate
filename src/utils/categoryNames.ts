type Named = { id: string; name: string; icon: string; space_id?: string | null };

/** Custom categories belong to a space, so two spaces can both have "Fuel". Adds the space's name to those. */
export function distinctCategoryNames<T extends Named>(categories: readonly T[], spaceName: (id: string) => string | undefined): T[] {
  const key = (category: Named) => category.name.trim().toLowerCase();
  const counts = new Map<string, number>();
  for (const category of categories) counts.set(key(category), (counts.get(key(category)) ?? 0) + 1);
  return categories.map((category) => {
    const space = category.space_id && counts.get(key(category))! > 1 ? spaceName(category.space_id) : undefined;
    return space ? { ...category, name: `${category.name} · ${space}` } : category;
  });
}
