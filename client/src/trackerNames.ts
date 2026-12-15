const trackerNames = new Map([
  ['KS', 'Khalid Shahin'],
  ['MB', 'Mohamed Bou'],
  ['FZ', 'Faaiz'],
  ['MA', 'Medani'],
  ['AK', 'Akram'],
  ['AZ', 'Aziz'],
])

export function trackerName(id: string) {
  return trackerNames.get(id.toUpperCase()) ?? id
}
