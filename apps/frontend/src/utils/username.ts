export interface UsernameParts {
  name: string
  tag: string
}

/**
 * Splits a Vext username ("Name#TAG") into its display name and its tag (with the leading '#').
 * Usernames without a tag return an empty tag.
 */
export function splitUsername(username: string | null | undefined): UsernameParts {
  const value = (username ?? '').trim()
  const separatorIndex = value.lastIndexOf('#')
  if (separatorIndex <= 0 || separatorIndex === value.length - 1) {
    return { name: value, tag: '' }
  }
  return { name: value.slice(0, separatorIndex), tag: value.slice(separatorIndex) }
}

export function displayName(username: string | null | undefined): string {
  return splitUsername(username).name
}
