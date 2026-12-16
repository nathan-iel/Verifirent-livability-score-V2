export type NeighborhoodLore = {
  key: string;
  area: string;
  era: string;
  title: string;
  history: string;
  funFact: string;
  landmarks: string[];
};

const DISTRICT_LORE: Array<{
  pattern: RegExp;
  lore: NeighborhoodLore;
}> = [
  {
    pattern: /\byaba\b|\bakoka\b|\bsabo\b|\balagomeji\b|\btejuosho\b|\bunilag\b/i,
    lore: {
      key: "yaba",
      area: "Yaba",
      era: "1920s Garden Suburb",
      title: "From Colonial Garden Estate to Silicon Lagoon",
      history:
        "Planned in the late 1920s as a planned mainland garden suburb after the bubonic plague outbreak, Yaba soon became Nigeria's academic cradle with Yaba Higher College (1932) and the University of Lagos (1962). Today, its leafy streets around Herbert Macaulay Way anchor Lagos's 'Silicon Lagoon' technology cluster.",
      funFact:
        "Yaba College of Technology, founded in 1947 as the successor to Yaba Higher College, is Nigeria's oldest tertiary educational institution.",
      landmarks: ["Herbert Macaulay Way", "Yaba Tech", "University of Lagos (Akoka)"],
    },
  },
  {
    pattern: /\blekki\b|\badmiralty\b|\bchevron\b|\bikate\b|\boniru\b|\bmaroko\b/i,
    lore: {
      key: "lekki",
      area: "Lekki Peninsula",
      era: "1990s Coastal Corridor",
      title: "Sand-Reclaimed Peninsula of Art & Modern Estates",
      history:
        "Built along the narrow sandy spit separating the Lagos Lagoon from the Atlantic Ocean, the Lekki corridor evolved rapidly in the 1990s from quiet coastal fishing villages into one of West Africa's fastest-growing residential and creative districts.",
      funFact:
        "The Lekki Conservation Centre preserves a 78-hectare mangrove sanctuary that hosts Africa's longest canopy walkway at 401 metres.",
      landmarks: ["Admiralty Way", "Lekki-Ikoyi Link Bridge", "Lekki Conservation Centre"],
    },
  },
  {
    pattern: /\bvictoria\s+island\b|\badeola\s+odeku\b|\bahmadu\s+bello\b|\bkuramo\b|\bakin\s+adesola\b/i,
    lore: {
      key: "victoria_island",
      area: "Victoria Island",
      era: "1950s Post-War Reclamation",
      title: "Swampland Turned Financial & Diplomatic Heart",
      history:
        "Originally an undeveloped mangrove swamp known around Kuramo Waters, Victoria Island was drained and sand-filled in the late 1950s to house embassies and upscale residences. Over subsequent decades it grew into Nigeria's primary corporate, banking, and hospitality hub.",
      funFact:
        "The Eko Atlantic shoreline extension directly south of Ahmadu Bello Way sits on land reclaimed from the Atlantic Ocean using the Great Wall of Lagos sea barrier.",
      landmarks: ["Adeola Odeku Street", "Kuramo Waters", "Eko Hotel & Eko Atlantic"],
    },
  },
  {
    pattern: /\bikoyi\b|\bbourdillon\b|\bawolowo\s+road\b|\bfalomo\b|\bglover\b/i,
    lore: {
      key: "ikoyi",
      area: "Ikoyi",
      era: "1895 Canal Separation",
      title: "Leafy Lagoon Island Carved by the MacGregor Canal",
      history:
        "Separated from Lagos Island in 1895 when Governor William MacGregor dug the MacGregor Canal, Ikoyi began as a European colonial residential reserve before welcoming Nigerian independence leaders and diplomats around Bourdillon Road and Glover Road.",
      funFact:
        "Ikoyi Club, established in 1938, sits on grounds that originally included an 18-hole golf course carved out of coastal bush.",
      landmarks: ["Bourdillon Road", "Awolowo Road", "Ikoyi Club & Falomo Bridge"],
    },
  },
  {
    pattern: /\bikeja\b|\ballen\b|\bopebi\b|\balausa\b|\bcomputer\s+village\b/i,
    lore: {
      key: "ikeja",
      area: "Ikeja",
      era: "1976 State Capital",
      title: "Awori Settlement Turned Lagos Capital & Tech Bazaar",
      history:
        "Named after the Awori deity 'Akeja', Ikeja expanded from quiet farmland and a colonial railway stop into an industrial hub in the 1960s and became the capital of Lagos State in 1976. Its central arteries connect government ministries in Alausa with the iconic Computer Village.",
      funFact:
        "Murtala Muhammed International Airport in Ikeja opened its new terminal in 1979, modeled after Amsterdam's Schiphol Airport.",
      landmarks: ["Allen Avenue", "Alausa Secretariat", "Ikeja City Mall & Computer Village"],
    },
  },
  {
    pattern: /\bagege\b|\botubu\b|\bpen\s*cinema\b/i,
    lore: {
      key: "agege",
      area: "Agege",
      era: "1900s Railway Hub",
      title: "Railway Crossroads & Birthplace of Agege Bread",
      history:
        "Agege grew around the northern Lagos railway station built in the early 1900s for kola nut and cocoa trade. In the 1920s, Jamaican entrepreneur Amos Shackleford opened a steam bakery here that gave Nigeria its beloved dense, chewy 'Agege Bread'.",
      funFact:
        "Pen Cinema Junction takes its name from an open-air cinema hall that served as a major cultural landmark for mainland families in the mid-20th century.",
      landmarks: ["Pen Cinema Junction", "Agege Railway Station", "Otubu & Capitol Road"],
    },
  },
  {
    pattern: /\bsurulere\b|\bbode\s+thomas\b|\badeniran\s+ogunsanya\b|\bojuelegba\b/i,
    lore: {
      key: "surulere",
      area: "Surulere",
      era: "1950s Planned Mainland",
      title: "Cradle of Nollywood, Afrobeats & Lagos Football",
      history:
        "Meaning 'Patience is rewarding' in Yoruba, Surulere was developed in the 1950s by the Lagos Executive Development Board to resettle families from central Lagos Island. It later hosted the 1973 All-Africa Games at the National Stadium and nurtured Nigerian cinema and highlife music.",
      funFact:
        "Wizkid, Fela Kuti's early Shrine circle, and the first wave of 1990s Nollywood video productions all famously intersected around Bode Thomas and Ojuelegba.",
      landmarks: ["National Stadium", "Bode Thomas Street", "Adeniran Ogunsanya Mall"],
    },
  },
  {
    pattern: /\bmarina\b|\blagos\s+island\b|\bcms\b|\bisale\s+eko\b|\bbroad\s+street\b|\bcampos\b/i,
    lore: {
      key: "lagos_island",
      area: "Lagos Island",
      era: "16th-Century Eko Kingdom",
      title: "Historic Heart of Eko & Afro-Brazilian Heritage",
      history:
        "Known indigenously as 'Eko' (originally an Awori farming and fishing camp later named 'Lagos' by Portuguese navigators), Lagos Island houses Iga Idunganran, the Oba's palace, alongside the 19th-century Brazilian Quarter ('Popo Aguda') built by Afro-Brazilian returnees.",
      funFact:
        "Tinubu Square marks the site of Nigeria's historic Independence Fountain and honours Madam Efunroye Tinubu, a formidable 19th-century Lagos merchant.",
      landmarks: ["Marina & CMS", "Iga Idunganran Palace", "Freedom Park & Broad Street"],
    },
  },
  {
    pattern: /\bebute[\s-]*metta\b|\boyingbo\b|\bidiroko\b|\blagos\s+mainland\b/i,
    lore: {
      key: "lagos_mainland",
      area: "Lagos Mainland",
      era: "1898 Railway Terminus",
      title: "Gateway Across the Lagoon & Railway Heritage",
      history:
        "Ebute Metta ('Three Landing Places') served as a safe mainland refuge for Egba converts in the 1860s before becoming the southern headquarters of the Nigerian Railway Corporation in 1898, anchoring the Carter Bridge link into Lagos Island.",
      funFact:
        "The Jaekel House inside the Ebute Metta railway compound is a restored 1898 colonial mansion that now operates as Nigeria's railway heritage museum.",
      landmarks: ["NRC Railway Compound (Jaekel House)", "Oyingbo Market", "Third Mainland Bridge"],
    },
  },
  {
    pattern: /\bfestac\b|\bamuwo\b|\bmile\s*2\b/i,
    lore: {
      key: "amuwo_odofin",
      area: "Amuwo-Odofin (Festac)",
      era: "1977 Pan-African Village",
      title: "Built for FESTAC '77, Home to Iconic Avenues",
      history:
        "Festac Town was purpose-built ahead of the Second World Black and African Festival of Arts and Culture (FESTAC '77) to house 45,000 artists and visitors from across the African diaspora, laid out on a numbered grid of avenues and closes.",
      funFact:
        "During FESTAC '77, Stevie Wonder, Miriam Makeba, and Sun Ra all performed in Lagos while staying within the festival circuits.",
      landmarks: ["Festac 2nd Avenue", "Festival Mall", "Mile 2 Interchange"],
    },
  },
  {
    pattern: /\bgbagada\b|\bshomolu\b|\bsomolu\b|\bbariga\b|\bpalmgrove\b|\bonipanu\b/i,
    lore: {
      key: "shomolu",
      area: "Shomolu & Gbagada",
      era: "1960s Printing Capital",
      title: "Lagos's Printing Guilds & Lagoon-Side Estates",
      history:
        "Shomolu grew into West Africa's busiest hub for offset printing presses, stationery craft, and publishing houses, while neighboring Gbagada developed in the 1970s–80s as a prized residential bridgehead linking mainland commuters directly to the Third Mainland Bridge.",
      funFact:
        "Bajulaiye and Morocco Road in Shomolu are so densely packed with print shops that wedding invitations, posters, and textbooks from across Nigeria are printed there.",
      landmarks: ["Gbagada Expressway", "Shomolu Printing Hub", "Bariga Jetty"],
    },
  },
  {
    pattern: /\bmagodo\b|\bogudu\b|\bmaryland\b|\bkosofe\b|\bketu\b|\bojota\b/i,
    lore: {
      key: "kosofe",
      area: "Kosofe (Ogudu & Magodo)",
      era: "1980s Ridge Estates",
      title: "Elevated Mainland Estates Along the Lagos-Ibadan Corridor",
      history:
        "Kosofe bridges the Ogun River floodplain and the higher inland ridges of Ogudu GRA and Magodo, established in the 1980s as planned gated residential schemes for civil servants and professionals commuting across both mainland and island axes.",
      funFact:
        "Mile 12 Market in Kosofe is one of Nigeria's largest fresh-produce wholesale markets, receiving daily harvests from northern and southwestern farmlands.",
      landmarks: ["Magodo Shangisha Ridge", "Ogudu GRA", "Maryland Independence Tunnel"],
    },
  },
  {
    pattern: /\bapapa\b|\bcreek\s+road\b/i,
    lore: {
      key: "apapa",
      area: "Apapa",
      era: "1913 Atlantic Wharf",
      title: "Nigeria's Historic Maritime Port & GRA",
      history:
        "First surveyed for deep-water quays in 1913 and officially opened in 1926, Apapa transformed Lagos into West Africa's foremost maritime gateway. Behind the busy Tin Can and Apapa wharves sits a surprisingly tranquil, tree-lined Government Reserved Area.",
      funFact:
        "The Apapa Wharf rail extension originally connected ocean freighters directly to northern Nigeria's groundnut and cotton corridors.",
      landmarks: ["Apapa Quays", "Creek Road", "Apapa Amusement Park"],
    },
  },
  {
    pattern: /\bmushin\b|\bilupeju\b|\bojuwoye\b/i,
    lore: {
      key: "mushin",
      area: "Mushin & Ilupeju",
      era: "Mid-20th Century Industrial Rise",
      title: "Bustling Street Culture Meets Planned Ilupeju Estates",
      history:
        "Originally an agricultural belt known for 'Ishin' (akee apple) trees—giving 'Mushin' ('Mu Ishin') its name—the area boomed alongside the Ilupeju industrial and residential estate planned in the 1960s by the Western Region housing authority.",
      funFact:
        "Ladipo Market near Mushin is widely regarded as West Africa's largest marketplace for automotive spare parts.",
      landmarks: ["Ilupeju Bye-Pass", "Ladipo Auto Market", "Ojuwoye Market"],
    },
  },
  {
    pattern: /\boshodi\b|\bisolo\b|\bokota\b|\bmafoluku\b/i,
    lore: {
      key: "oshodi_isolo",
      area: "Oshodi-Isolo",
      era: "1950s Transit Crossroad",
      title: "Central Transit Interchange & Okota Estates",
      history:
        "Named after Chief Oshodi Tapa, a trusted 19th-century warrior and diplomat to Oba Kosoko, Oshodi evolved into Lagos's central transport hub connecting airport, rail, and BRT routes, bordered by dense residential streets in Isolo and Okota.",
      funFact:
        "The Oshodi Transport Interchange opened in 2019 as one of West Africa's largest multi-terminal bus hubs.",
      landmarks: ["Oshodi Transport Interchange", "Ago Palace Way", "Isolo Industrial Estate"],
    },
  },
  {
    pattern: /\balimosho\b|\begbeda\b|\bikotun\b|\babule\s*egba\b|\biyana\s*ipaja\b/i,
    lore: {
      key: "alimosho",
      area: "Alimosho",
      era: "Awori Frontier Heritage",
      title: "Lagos's Most Populous Residential Heart",
      history:
        "Originally a cluster of Egba and Awori agrarian villages including Egbeda, Ipaja, and Ikotun, Alimosho grew into the largest Local Government Area in Lagos by population, powered by lively neighbourhood markets and rapidly urbanizing estates.",
      funFact:
        "Alimosho covers roughly one-quarter of Lagos mainland's urban residential sprawl and connects the city to the Ogun State borderlands.",
      landmarks: ["Iyana-Ipaja Interchange", "Egbeda-Akowonjo Axis", "Abule-Egba Flyover"],
    },
  },
  {
    pattern: /\bifako\b|\bijaiye\b|\bogba\b|\bfagba\b|\biju\b/i,
    lore: {
      key: "ifako_ijaiye",
      area: "Ifako-Ijaiye & Ogba",
      era: "19th-Century Cocoa & Waterworks",
      title: "Home to Lagos's Pioneer Cocoa Farms & Iju Waterworks",
      history:
        "In 1907, Lagos's first modern piped water treatment plant was commissioned at Iju in Ifako-Ijaiye, while local merchant J.K. Coker pioneered commercial cocoa farming at Agege-Ifako around the same period.",
      funFact:
        "Iju Waterworks has supplied treated drinking water to metropolitan Lagos for more than a century.",
      landmarks: ["Iju Waterworks", "Ogba Sunday Market", "Fagba Junction"],
    },
  },
  {
    pattern: /\bikorodu\b|\bbenson\b/i,
    lore: {
      key: "ikorodu",
      area: "Ikorodu",
      era: "17th-Century Remo Roots",
      title: "Lagoon-Side Kingdom & Fastest-Growing Northern Hub",
      history:
        "Founded in the 17th century by Remo settlers from Offin in Sagamu ('Oko Odu' — farm of bitter herbs), Ikorodu served as a strategic trading port across the Lagos Lagoon long before the Ikorodu Road and BRT corridor linked it tightly to central Lagos.",
      funFact:
        "Ikorodu hosts the famous 'Liwe' and 'Agemo' masquerade festivals and Nigeria's largest ceramic and lighter-port industrial zones.",
      landmarks: ["Ikorodu Ferry Terminal", "Ikorodu GRA", "LASPOTECH / LASUSTECH"],
    },
  },
  {
    pattern: /\bibeju\b|\bsangotedo\b|\blakowe\b|\belekko\b/i,
    lore: {
      key: "ibeju_lekki",
      area: "Ibeju-Lekki",
      era: "Ancient Lagoon Villages to Free Zone",
      title: "Atlantic Coastline Transforming into an Industrial Frontier",
      history:
        "Stretching east from Sangotedo past Lakowe and Eleko Beach, Ibeju-Lekki blends centuries-old coastal fishing settlements with modern golf estates and the Lekki Free Trade Zone and Deep Sea Port.",
      funFact:
        "Eleko Beach and Lakowe Lakes sit along a barrier shoreline flanked simultaneously by the Atlantic surf and calm freshwater lagoons.",
      landmarks: ["Lakowe Lakes Golf Estate", "Eleko Beach", "Lekki Deep Sea Port Corridor"],
    },
  },
  {
    pattern: /\bbadagry\b/i,
    lore: {
      key: "badagry",
      area: "Badagry",
      era: "1425 Coastal Settlement",
      title: "Historic Atlantic Gateway & First Storey Building",
      history:
        "Founded around 1425 along a sheltered creek west of Lagos, Badagry holds some of Nigeria's deepest historical landmarks, including the Agia Tree where Christianity was first preached in Nigeria in 1842 and the 1845 First Storey Building on Marina.",
      funFact:
        "Nigeria's very first storey building, constructed by Reverend Henry Townsend in 1845 on Badagry Marina, still stands today as a museum.",
      landmarks: ["First Storey Building (1845)", "Point of No Return (Gberefu)", "Badagry Heritage Museum"],
    },
  },
  {
    pattern: /\bepe\b/i,
    lore: {
      key: "epe",
      area: "Epe",
      era: "1851 Lagoon Town",
      title: "Lagoon Fishing Capital Framed by Quiet Hills",
      history:
        "Settled by fishermen and bolstered in 1851 when Oba Kosoko relocated there with loyal chiefs from Lagos Island, Epe is celebrated for its calm lagoon breeze, rolling red-earth hills, and vibrant morning fish markets.",
      funFact:
        "Epe's Oluwo Fish Market is one of Lagos State's premier spots for freshly caught tilapia, prawns, and lagoon crabs straight from wooden canoes.",
      landmarks: ["Oluwo Fish Market", "Epe Marina", "Yaba Tech Epe Campus"],
    },
  },
  {
    pattern: /\bojo\b|\balaba\b|\bokokomaiko\b|\blasu\b/i,
    lore: {
      key: "ojo",
      area: "Ojo",
      era: "16th-Century Riverine Trade",
      title: "University Campus, Alaba Market & Creekside Heritage",
      history:
        "Anchored along the Badagry Creek and Lagos-Badagry Expressway, Ojo pairs historic riverine communities with Lagos State University (LASU, founded 1983) and the sprawling Alaba International Electronics Market.",
      funFact:
        "Alaba International Market in Ojo is renowned across West Africa as a hub for electronics distribution and independent music pressing.",
      landmarks: ["Lagos State University (LASU)", "Alaba International Market", "Ojo Military Cantonment"],
    },
  },
  {
    pattern: /\bajeromi\b|\bajegunle\b|\bboundary\b/i,
    lore: {
      key: "ajeromi_ifelodun",
      area: "Ajeromi-Ifelodun (Ajegunle)",
      era: "Mid-20th Century Melting Pot",
      title: "Legendary Breeding Ground of Nigerian Music & Football Stars",
      history:
        "Developed beside the Apapa ports as a lively working-class melting pot, Ajegunle ('Where riches dwell') earned fame nationwide as 'AJ City' for producing iconic Nigerian Afrobeat/galala musicians and Super Eagles footballers.",
      funFact:
        "Football stars Samson Siasia, Taribo West, and Odion Ighalo, along with music pioneer Daddy Showkey, all honed their craft on Ajegunle's streets.",
      landmarks: ["Boundary Market", "Tolu School Complex", "Maracana Stadium Ajegunle"],
    },
  },
];

const DEFAULT_LAGOS_LORE: NeighborhoodLore = {
  key: "lagos_metro",
  area: "Metropolitan Lagos",
  era: "Awori & Lagoon Heritage",
  title: "Where Lagoon Creeks Meet Fast-Growing Neighbourhoods",
  history:
    "Lagos grew from indigenous Awori fishing settlements around the Lagos Lagoon into Africa's most dynamic coastal metropolis. Every neighbourhood carries its own rhythm shaped by historic trade roads, bridges across the lagoon, and evolving local infrastructure.",
  funFact:
    "Lagos State spans over 180 kilometres of Atlantic coastline and lagoon waterways, yet remains Nigeria's smallest state by land area.",
  landmarks: ["Lagos Lagoon", "Third Mainland Bridge", "Carter Bridge"],
};

export function lookupLagosLore(input: {
  address?: string | null;
  formattedAddress?: string | null;
  lga?: string | null;
}): NeighborhoodLore {
  const streetText = [input.address, input.formattedAddress]
    .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
    .join(" ");

  if (streetText) {
    for (const entry of DISTRICT_LORE) {
      if (entry.pattern.test(streetText)) {
        return entry.lore;
      }
    }
  }

  if (input.lga && input.lga.trim().length > 0) {
    for (const entry of DISTRICT_LORE) {
      if (entry.pattern.test(input.lga)) {
        return entry.lore;
      }
    }
  }

  return DEFAULT_LAGOS_LORE;
}
