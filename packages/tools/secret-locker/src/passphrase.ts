const WORDLIST: readonly string[] = `
  acorn agate alder amber anchor anise apple apron arbor arrow aspen atlas
  attic audio avian azure badge baker bamboo banjo barge basil basin bison
  blade bloom bluff board bongo botan boxer brace braid bravo bread briar
  brick brine brisk brook brush cabin cable cacao cache cairn camel canal
  canoe caper carve cedar cello chalk chant charm chart chase chess chime
  chord cider cigar civic clamp clash clasp clean clear cleft cliff climb
  cloak clock cloud clove coach coast cobra cocoa comet coral corgi couch
  court craft crane crate creek crest crisp croft crown crumb crust cubic
  cumin curio curve cycle daisy dance dandy delta denim depot derby diode
  diver dodge donor draft drape drift drill drone drove druid dunes dusk
  eagle earth easel ebony eddy egret elbow elder ember emcee enamel entry
  epoch equal equip ergo essay ether evoke exact fable facet faint falcon
  farce feast fennel ferry fetch fiber field fiery finch fjord flank flare
  flash flask fleet flint float flock flora floss flour fluke flume flute
  focus foggy folio forge forte forum foyer frame frank fresh frisk frond
  front frost fruit fudge fungi gale gambit gamma garden garnet gauge gauze
  gavel gecko gelid gemmy genie genre geode giant giddy ginger glade gland
  glare glass glaze gleam glean glide glint globe gloom glory gloss glove
  gnome goblet gold golem goose gorge gouda grace grade graft grain grand
  grant grape graph grasp grass grate gravel graze green greet grief grill
  grime grind gripe grit groan groin groom grove growl gruel grunt guard
  guava guide guild guile
`
  .trim()
  .split(/\s+/);

export function generateMemorablePassphrase(wordCount = 5): string {
  const bytes = new Uint8Array(wordCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => WORDLIST[b] ?? '')
    .filter(Boolean)
    .join('-');
}
