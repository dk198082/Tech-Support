/** The approved internal choices for case ownership and next-action responsibility. */
export const CASE_RESPONSIBILITY_PEOPLE = [
  { name: "Bushey, Brian", email: "BBushey@tiniusolsen.com" },
  { name: "Camp, Shannon", email: "SCamp@tiniusolsen.com" },
  { name: "Costa, James", email: "JCosta@tiniusolsen.com" },
  { name: "Gabriel, Monroy", email: "MGabriel@tiniusolsen.com" },
  { name: "Jansen, Brian", email: "BJansen@tiniusolsen.com" },
  { name: "Kiser, Mike", email: "mkiser@tiniusolsen.com" },
  { name: "Mullen, Brian", email: "bmullen@tiniusolsen.com" },
  { name: "Neale Apsey", email: "Neale.Apsey@TiniusOlsen.co.uk" },
  { name: "Paul Codd", email: "Paul.Codd@tiniusolsen.co.uk" },
].map(person => ({ ...person, value: person.email.toLowerCase() }));

export function caseResponsibilityPersonName(value: string): string | undefined {
  return CASE_RESPONSIBILITY_PEOPLE.find(person => person.value === value.trim().toLowerCase())?.name;
}
