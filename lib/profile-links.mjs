export function memberProfileHref(idOrPerson) {
  const id = typeof idOrPerson === "string" ? idOrPerson : idOrPerson?.id;
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(id)
    ? `/profile/${encodeURIComponent(id)}` : null;
}
