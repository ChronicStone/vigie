const repository = 'https://github.com/ChronicStone/vigie'

export default defineAppConfig({
  seo: { titleTemplate: '%s · Vigie', title: 'Vigie documentation', description: 'Install Vigie, connect your services, and follow work after the response.' },
  github: { owner: 'ChronicStone', name: 'vigie', url: repository, branch: 'main', rootDir: 'site' },
  header: { title: 'Vigie' },
  ui: { colors: { primary: 'neutral', neutral: 'neutral' } },
})
