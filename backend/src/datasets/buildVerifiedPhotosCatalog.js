/* Builds `processed/verified_location_photos.json` using live Wikimedia Commons & Wikipedia APIs.
   Every entry stores:
     - url (verified HTTP-200 Wikimedia Commons 960px thumbnail URL)
     - locationName, attractionName, caption
     - sourceUrl (Wikimedia Commons File page), credit (clean author), license, provider, width, height
   Enforces non-portrait dimensions, non-SVG/map/flag/montage filtering, and coordinate proximity. */

const fs = require('fs');
const path = require('path');
const { LANDSCAPES, CITIES, PLACES } = require('../content/india');
const { INDIA_DESTINATIONS_CATALOG } = require('./indiaCatalog');
const { fetchJson, DEFAULT_USER_AGENT } = require('../services/providers/httpClient');
const {
  CATALOG_PATH,
  fetchCommonsImageInfo,
  cleanCredit,
  hasDistinctiveMatch,
  normalizePhotoRecord,
  canonicalMediaKeys,
} = require('../services/providers/media');

const STARTER_PATH = path.resolve(__dirname, 'processed/starter_pack_cleaned.json');
const CURATED_PATH = path.resolve(__dirname, 'processed/curated_trips_india.json');

const BAD_FILE_RE = /(flag|coat[_ ]of[_ ]arms|seal|emblem|logo|locator|district[_ ]map|roadmap|map[_ ]of|[_ -]map\.|(?:^|[_ -])map[_ -]|coastmap|northeast[_ ]india\.|diagram|chart|signature|blank|icon|collage|montage|infographic|stamp|coin|portrait|headshot|annotated|landsat|earth[_ ]observatory|satellite|pannini|rub[_ ]al[_ ]khali|ca\._1[0-8]\d\d|edward[-_ ]weller|AMH-\d+|bird's[_ ]eye|signboard|ticket[_ ]counter|babbler|owlet|sunbird|grassbird|blackbird|flycatcher|warbler|bulbul|drongo|bee-eater|kingfisher|egret|heron|cormorant|lapwing|engraving|lithograph|etching|(?:railway|metro|train)[_ ]station|airport|bus[_ ]stand|hospital|bedded|prime[_ ]minister|narendra[_ ]modi|chief[_ ]minister|politician|election|car[_ ]rally|flood[_ ]affected|fruitshop|grand[_ ]bahama|ganagapura|hired[_ ]taxi|started_from|trucks?[_ ]on|mahindra[_ ]thar|compact[_ ]suv|(?:^|\/|\d+px-)thumbnail\.jpg|\.svg|\.gif|\.pdf|\.tif)/i;
const BAD_DESC_RE = /(indian politician|politician|actor|actress|film|movie|album|song|cricketer|footballer|athlete|species|genus|plant|insect|constituency|assembly|lok sabha|vidhan sabha|disambiguation|monarch|maharana|maharaja|king of|emperor|railway division|census town)/i;

// Canonical Wikipedia page titles for Indian destinations, stops, and landmarks
const CANONICAL_WIKI_TITLES = {
  // Landscapes
  'landscape:himalayas': 'Valley of Flowers National Park',
  'landscape:rivers-valleys': 'Devprayag',
  'landscape:desert': 'Thar Desert',
  'landscape:coast': 'Varkala Beach',
  'landscape:northeast': 'Living root bridge',
  'landscape:culture-heritage': 'Hawa Mahal',

  // Cities & Places (avoids city montages by picking the city's flagship landmark or skyline)
  delhi: 'India Gate',
  'new delhi': 'India Gate',
  jaipur: 'Hawa Mahal',
  varanasi: 'Dashashwamedh Ghat',
  mumbai: 'Gateway of India',
  bengaluru: 'Vidhana Soudha',
  bangalore: 'Vidhana Soudha',
  kolkata: 'Victoria Memorial, Kolkata',
  kochi: 'Chinese fishing nets',
  guwahati: 'Kamakhya Temple',
  srinagar: 'Dal Lake',
  lucknow: 'Rumi Darwaza',
  indore: 'Rajwada',
  agra: 'Taj Mahal',
  chandigarh: 'Rock Garden of Chandigarh',
  jodhpur: 'Mehrangarh Fort',
  jaisalmer: 'Jaisalmer Fort',
  mysuru: 'Mysore Palace',
  mysore: 'Mysore Palace',
  udaipur: 'City Palace, Udaipur',
  manali: 'Solang Valley',
  kasol: 'Parvati Valley',
  'spiti valley': 'Key Monastery',
  spiti: 'Key Monastery',
  kaza: 'Key Monastery',
  rishikesh: 'Laxman Jhula',
  nainital: 'Nainital Lake',
  gulmarg: 'Gulmarg',
  pahalgam: 'Betaab Valley',
  sonamarg: 'Sonamarg',
  sarnath: 'Dhamek Stupa',
  ayodhya: 'Ram Janmabhoomi',
  pushkar: 'Pushkar Lake',
  ranthambore: 'Ranthambore Fort',
  lonavala: 'Rajmachi',
  rajmachi: 'Rajmachi',
  alibaug: 'Kolaba Fort',
  'north goa': 'Fort Aguada',
  goa: 'Palolem Beach',
  gokarna: 'Om Beach, Gokarna',
  coorg: 'Abbey Falls',
  munnar: 'Munnar',
  alappuzha: 'Alappuzha',
  alleppey: 'Alappuzha',
  sundarbans: 'Sundarbans National Park',
  shantiniketan: 'Santiniketan',
  shillong: 'Umiam Lake',
  'shillong & sohra': 'Umiam Lake',
  'sohra (cherrapunji)': 'Nohkalikai Falls',
  sohra: 'Nohkalikai Falls',
  cherrapunji: 'Nohkalikai Falls',
  kaziranga: 'Kaziranga National Park',
  'kaziranga & guwahati': 'Kaziranga National Park',
  leh: 'Leh Palace',
  'leh ladakh': 'Pangong Tso',
  ladakh: 'Pangong Tso',
  bhopal: 'Upper Lake (Bhopal)',
  jabalpur: 'Dhuandhar Falls',
  pachmarhi: 'Pachmarhi',
  khajuraho: 'Khajuraho Group of Monuments',
  darjeeling: 'Darjeeling Himalayan Railway',
  gangtok: 'Gangtok',
  amritsar: 'Golden Temple',
  hyderabad: 'Charminar',
  'chennai & mahabalipuram': 'Group of Monuments at Mahabalipuram',
  chennai: 'Marina Beach',
  mahabalipuram: 'Shore Temple',
  varkala: 'Varkala Beach',
  'chhatrapati sambhajinagar (ajanta & ellora)': 'Ellora Caves',
  aurangabad: 'Bibi Ka Maqbara',
  ajanta: 'Ajanta Caves',
  ellora: 'Ellora Caves',
  puducherry: 'Pondicherry',
  pondicherry: 'Pondicherry',
  shimla: 'The Ridge, Shimla',
  'puri & konark': 'Konark Sun Temple',
  puri: 'Jagannath Temple, Puri',
  konark: 'Konark Sun Temple',
  'andaman islands (sri vijaya puram)': 'Radhanagar Beach',
  'andaman islands': 'Radhanagar Beach',
  'port blair': 'Cellular Jail',
  havelock: 'Radhanagar Beach',
  'swaraj dweep': 'Radhanagar Beach',
  'neil island': 'Neil Island',
  'shaheed dweep': 'Neil Island',
  ujjain: 'Mahakaleshwar Jyotirlinga',
  mandu: 'Mandu, Madhya Pradesh',
  madurai: 'Meenakshi Temple',
  ooty: 'Ooty',
  pune: 'Shaniwar Wada',
  'shaniwar wada': 'Shaniwar Wada',
  visakhapatnam: 'RK Beach',
  kodaikanal: 'Kodaikanal',
  wayanad: 'Wayanad',
  thekkady: 'Periyar National Park',
  kumarakom: 'Vembanad',
  kovalam: 'Kovalam',
  bekal: 'Bekal Fort',
  kanyakumari: 'Vivekananda Rock Memorial',
  rameswaram: 'Ramanathaswamy Temple',
  thanjavur: 'Brihadisvara Temple, Thanjavur',
  chettinad: 'Chettinad',
  tirupati: 'Venkateswara Temple, Tirumala',
  gandikota: 'Gandikota',
  araku: 'Araku Valley',
  lepakshi: 'Veerabhadra Temple, Lepakshi',
  badami: 'Badami cave temples',
  aihole: 'Aihole',
  pattadakal: 'Pattadakal',
  chikmagalur: 'Mullayanagiri',
  kabini: 'Kabini River',
  bandipur: 'Bandipur National Park',
  nagarhole: 'Nagarhole National Park',
  hampi: 'Vittala Temple, Hampi',
  mahabaleshwar: 'Mahabaleshwar',
  panchgani: 'Panchgani',
  matheran: 'Matheran',
  tarkarli: 'Tarkarli',
  sindhudurg: 'Sindhudurg Fort',
  nashik: 'Trimbakeshwar Shiva Temple',
  diu: 'Diu Fort',
  'rann of kutch': 'Rann of Kutch',
  kutch: 'Rann of Kutch',
  bhuj: 'Aina Mahal',
  dholavira: 'Dholavira',
  gir: 'Gir National Park',
  somnath: 'Somnath temple',
  dwarka: 'Dwarkadhish Temple',
  ahmedabad: 'Sabarmati Ashram',
  modhera: 'Sun Temple, Modhera',
  kevadia: 'Statue of Unity',
  udaipur_tripura: 'Neermahal',
  agartala: 'Ujjayanta Palace',
  neermahal: 'Neermahal',
  unakoti: 'Unakoti',
  tawang: 'Tawang Monastery',
  ziro: 'Ziro',
  bomdila: 'Bomdila',
  majuli: 'Majuli',
  dzukou: 'Dzüko Valley',
  kohima: 'Kohima War Cemetery',
  imphal: 'Loktak Lake',
  loktak: 'Loktak Lake',
  aizawl: 'Aizawl',
  mawlynnong: 'Mawlynnong',
  dawki: 'Dawki',
  nongriat: 'Living root bridge',
  pelling: 'Pelling',
  lachung: 'Lachung',
  lachen: 'Lachen, Sikkim',
  gurudongmar: 'Gurudongmar Lake',
  yumthang: 'Yumthang Valley',
  tsomgo: 'Lake Tsomgo',
  kalimpong: 'Kalimpong',
  'bodh gaya': 'Mahabodhi Temple',
  nalanda: 'Nalanda',
  rajgir: 'Rajgir',
  patna: 'Golghar',
  ranchi: 'Hundru Falls',
  kanha: 'Kanha Tiger Reserve',
  bandhavgarh: 'Bandhavgarh National Park',
  pench: 'Pench National Park',
  satpura: 'Satpura National Park',
  tadoba: 'Tadoba Andhari Tiger Reserve',
  sanchi: 'Sanchi',
  bhimbetka: 'Bhimbetka rock shelters',
  orchha: 'Orchha',
  maheshwar: 'Maheshwar',
  omkareshwar: 'Omkareshwar',
  gwalior: 'Gwalior Fort',
  haridwar: 'Har Ki Pauri',
  kedarnath: 'Kedarnath Temple',
  badrinath: 'Badrinath Temple',
  gangotri: 'Gangotri',
  yamunotri: 'Yamunotri',
  auli: 'Auli, India',
  chopta: 'Tungnath',
  tungnath: 'Tungnath',
  kedarkantha: 'Kedarkantha',
  'valley of flowers': 'Valley of Flowers National Park',
  hemkund: 'Hemkund Sahib',
  'jim corbett': 'Jim Corbett National Park',
  corbett: 'Jim Corbett National Park',
  mussoorie: 'Mussoorie',
  munsiyari: 'Munsiyari',
  binsar: 'Binsar Wildlife Sanctuary',
  almora: 'Almora',
  dehradun: 'Robber\'s Cave',
  dharamshala: 'McLeod Ganj',
  'mcleod ganj': 'Tsuglagkhang',
  dalhousie: 'Dalhousie, India',
  khajjiar: 'Khajjiar',
  'bir billing': 'Bir, Himachal Pradesh',
  tirthan: 'Great Himalayan National Park',
  chitkul: 'Chitkul',
  kalpa: 'Kalpa, Himachal Pradesh',
  nako: 'Nako, Himachal Pradesh',
  tabo: 'Tabo Monastery',
  chandratal: 'Chandra Taal',
  hikkim: 'Hikkim',
  langza: 'Langza',
  kargil: 'Kargil',
  nubra: 'Nubra Valley',
  'nubra valley': 'Hunder',
  hunder: 'Hunder',
  'pangong tso': 'Pangong Tso',
  pangong: 'Pangong Tso',
  turtuk: 'Turtuk',
  'tso moriri': 'Tso Moriri',
  zanskar: 'Zanskar',
  hanle: 'Hanle',
  gurez: 'Gurez Valley',
  kumbhalgarh: 'Kumbhalgarh',
  nathdwara: 'Shrinathji Temple',
  'sam sand dunes': 'Thar Desert',
  'sam dunes': 'Thar Desert',
  'mount abu': 'Nakki Lake',
  'nakki lake': 'Nakki Lake',
  dilwara: 'Dilwara Temples',
  ajmer: 'Ajmer Sharif Dargah',
  bikaner: 'Junagarh Fort',
  'junagarh fort': 'Junagarh Fort',
  deshnok: 'Karni Mata Temple',
  mandawa: 'Mandawa',
  bundi: 'Taragarh Fort, Bundi',
  'bundi palace': 'Taragarh Fort, Bundi',
  chittorgarh: 'Chittor Fort',
  kota: 'Garh Palace, Kota',
  fatehpur: 'Fatehpur, Rajasthan',
  'fatehpur sikri': 'Fatehpur Sikri',
  mathura: 'Krishna Janmasthan Temple Complex',
  vrindavan: 'Prem Mandir, Vrindavan',
  prayagraj: 'Triveni Sangam',
  lakshadweep: 'Agatti Island',
  agatti: 'Agatti Island',
  bangaram: 'Bangaram Atoll',
  // International demo trips
  bali: 'Pura Ulun Danu Bratan',
  ubud: 'Tegallalang',
  'nusa penida': 'Nusa Penida',
  'tanah lot': 'Tanah Lot',
  'hanoi & ha long bay': 'Ha Long Bay',
  hanoi: 'Hoan Kiem Lake',
  'ha long bay': 'Ha Long Bay',
  'thimphu, punakha & paro': 'Paro Taktsang',
  bhutan: 'Paro Taktsang',
  paro: 'Paro Taktsang',
  punakha: 'Punakha Dzong',
  thimphu: 'Thimphu',
  // Specific Landmarks
  'city palace': 'City Palace, Jaipur',
  'city palace::udaipur': 'City Palace, Udaipur',
  'city palace udaipur': 'City Palace, Udaipur',
  'jagdish temple': 'Jagdish Temple, Udaipur',
  'lake pichola': 'Lake Pichola',
  'saheliyon-ki-bari': 'Saheliyon-ki-Bari',
  'sajjangarh monsoon palace': 'Monsoon Palace',
  'bagore ki haveli': 'Bagore Ki Haveli',
  'red fort': 'Red Fort',
  'qutub minar': 'Qutub Minar',
  'humayun\'s tomb': 'Humayun\'s Tomb',
  'india gate': 'India Gate',
  'jama masjid': 'Jama Masjid, Delhi',
  'amber fort': 'Amber Fort',
  'hawa mahal': 'Hawa Mahal',
  'jantar mantar': 'Jantar Mantar, Jaipur',
  'dashashwamedh ghat': 'Dashashwamedh Ghat',
  'kashi vishwanath temple': 'Kashi Vishwanath Temple',
  'manikarnika ghat': 'Manikarnika Ghat',
  'assi ghat': 'Assi Ghat',
  'gateway of india': 'Gateway of India',
  'chhatrapati shivaji maharaj terminus': 'Chhatrapati Shivaji Terminus',
  'elephanta caves': 'Elephanta Caves',
  'marine drive': 'Marine Drive, Mumbai',
  'lalbagh botanical garden': 'Lalbagh Botanical Garden',
  'cubbon park': 'Cubbon Park',
  'bangalore palace': 'Bangalore Palace',
  'tipu sultan\'s summer palace': 'Tipu Sultan\'s Summer Palace',
  'victoria memorial': 'Victoria Memorial, Kolkata',
  'howrah bridge': 'Howrah Bridge',
  'dakshineswar kali temple': 'Dakshineswar Kali Temple',
  'indian museum': 'Indian Museum',
  'chinese fishing nets': 'Chinese fishing nets',
  'mattancherry palace': 'Mattancherry Palace',
  'paradesi synagogue': 'Paradesi Synagogue',
  'st. francis church': 'St. Francis Church, Kochi',
  'kamakhya temple': 'Kamakhya Temple',
  'umananda temple': 'Umananda Temple',
  'assam state museum': 'Assam State Museum',
  'dal lake': 'Dal Lake',
  'shalimar bagh': 'Shalimar Bagh, Srinagar',
  'nishat bagh': 'Nishat Bagh',
  'hazratbal shrine': 'Hazratbal Shrine',
  'bara imambara': 'Bara Imambara',
  'rumi darwaza': 'Rumi Darwaza',
  'chota imambara': 'Chota Imambara',
  'the residency': 'The Residency, Lucknow',
  'taj mahal': 'Taj Mahal',
  'agra fort': 'Agra Fort',
  'mehrangarh fort': 'Mehrangarh',
  'jaisalmer fort': 'Jaisalmer Fort',
  'mysore palace': 'Mysore Palace',
  'rajwada': 'Rajwada',
  'lal bagh palace': 'Lal Bagh Palace',
  'sukhna lake': 'Sukhna Lake',
  'rock garden of chandigarh': 'Rock Garden of Chandigarh',
  'jaswant thada': 'Jaswant Thada',
  'patwon ki haveli': 'Patwon Ki Haveli',
  'chamundeshwari temple': 'Chamundeshwari Temple',
  'hadimba temple': 'Hidimba Devi Temple',
  'solang valley': 'Solang Valley',
  'parvati valley': 'Parvati Valley',
  manikaran: 'Manikaran',
  'key monastery': 'Key Monastery',
  'chandra taal': 'Chandra Taal',
  'laxman jhula': 'Laxman Jhula',
  'triveni ghat': 'Triveni Ghat',
  'nainital lake': 'Nainital Lake',
  'naina devi temple': 'Naina Devi Temple, Nainital',
  'gulmarg gondola': 'Gulmarg Gondola',
  'st marys church': 'St. Mary\'s Church, Gulmarg',
  'betaab valley': 'Betaab Valley',
  'aru valley': 'Aru, Jammu and Kashmir',
  'thajiwas glacier': 'Thajiwas Glacier',
  'zoji la': 'Zoji La',
  'dhamek stupa': 'Dhamek Stupa',
  'sarnath museum': 'Sarnath Museum',
  'ram janmabhoomi': 'Ram Mandir, Ayodhya',
  'hanuman garhi': 'Hanuman Garhi, Ayodhya',
  'pushkar lake': 'Pushkar Lake',
  'brahma temple': 'Brahma Temple, Pushkar',
  'ranthambore fort': 'Ranthambore Fort',
  'ranthambore national park': 'Ranthambore National Park',
  'karla caves': 'Karla Caves',
  'kolaba fort': 'Kolaba Fort',
  'alibaug beach': 'Alibaug',
  'fort aguada': 'Fort Aguada',
  'basilica of bom jesus': 'Basilica of Bom Jesus',
  'om beach': 'Om Beach, Gokarna',
  'mirjan fort': 'Mirjan Fort',
  'abbey falls': 'Abbey Falls',
  'namdroling monastery': 'Namdroling Monastery',
  'eravikulam national park': 'Eravikulam National Park',
  'mattupetty dam': 'Mattupetty Dam',
  vembanad: 'Vembanad',
  'alappuzha lighthouse': 'Alappuzha Light',
  'sundarbans national park': 'Sundarbans National Park',
  'sajnekhali wildlife sanctuary': 'Sajnekhali Wildlife Sanctuary',
  'visva bharati university': 'Visva-Bharati University',
  santiniketan: 'Santiniketan',
  'umiam lake': 'Umiam Lake',
  'elephant falls': 'Elephant Falls',
  'nohkalikai falls': 'Nohkalikai Falls',
  'living root bridge': 'Living root bridge',
  'kaziranga national park': 'Kaziranga National Park',
  'brahmaputra river': 'Brahmaputra River',
  'sarafa bazaar': 'Indore',
  'chappan dukan': 'Indore',
  'upper lake': 'Upper Lake (Bhopal)',
  'taj ul masajid': 'Taj-ul-Masajid',
  'tribal museum': 'Madhya Pradesh Tribal Museum',
  'mahakaleshwar temple': 'Mahakaleshwar Jyotirlinga',
  'ram ghat': 'Ujjain',
  'jahaz mahal': 'Jahaz Mahal',
  'hindola mahal': 'Hindola Mahal',
  dhoopgarh: 'Dhupgarh',
  'dudhsagar falls': 'Dudhsagar Falls',
  'baga beach': 'Baga, Goa',
  'baga anjuna coast': 'Anjuna',
  'fontainhas latin quarter': 'Fontainhas, Panaji',
  'dochula pass': 'Dochula Pass',
  'buddha dordenma': 'Buddha Dordenma statue',
  'bhaja caves': 'Bhaja Caves',
  'lohagad fort': 'Lohagad',
  'dhankar monastery': 'Dhankar Gompa',
  'pin valley national park': 'Pin Valley National Park',
  kibber: 'Kibber',
  'tabo monastery': 'Tabo Monastery',
  'rajwada palace': 'Rajwada',
  'st mary s church': 'St. Mary\'s Church, Gulmarg',
  'st. mary\'s church': 'St. Mary\'s Church, Gulmarg',
  'sri harmandir sahib golden temple': 'Golden Temple',
  'city palace jaipur': 'City Palace, Jaipur',
  'itimad ud daulah tomb': 'Tomb of I\'timad-ud-Daulah',
  'lotus mahal precinct': 'Hampi',
  'coracle tungabhadra crossing': 'Tungabhadra River',
  'ross island netaji subhas chandra bose island': 'Netaji Subhas Chandra Bose Island',
  'attari wagah retreat ceremony': 'Attari–Wagah border ceremony',
  'kashi vishwanath corridor': 'Kashi Vishwanath Temple',
  'laxman jhula area': 'Lakshman Jhula',
  'beatles ashram chaurasi kutia': 'Beatles Ashram',
  'kibber wildlife sanctuary zone': 'Kibber',
  'chandratal lake trail': 'Chandra Taal',
  'elephanta caves ferry': 'Elephanta Caves',
  'bandra seafront': 'Bandstand Promenade',
  'india gate kartavya path': 'India Gate',
  'chandni chowk heritage lanes': 'Chandni Chowk',
  'vidhana soudha precinct': 'Vidhana Soudha',
  'raja s seat viewpoint': 'Raja\'s Seat',
  'mahabalipuram shore temple excursion': 'Shore Temple',
  'howrah bridge mullik ghat': 'Howrah Bridge',
  'white town promenade': 'Pondicherry',
  'auroville matrimandir viewpoint': 'Matrimandir',
  'the ridge mall road': 'The Ridge, Shimla',
  'kufri mashobra cedar trails': 'Kufri, India',
  'shree jagannath temple precinct': 'Jagannath Temple, Puri',
  'chilika lake excursion': 'Chilika Lake',
  'kaziranga central kohora range': 'Kaziranga National Park',
  'western bagori wetland range': 'Kaziranga National Park',
  'jaisalmer living fort': 'Jaisalmer Fort',
  'sam sand dunes desert fringe': 'Thar Desert',
  'kuldhara heritage village': 'Kuldhara',
  'sanchi bhimbetka excursions': 'Sanchi',
  'satpura forest trails': 'Satpura National Park',
  'panna national park zone': 'Panna National Park',
  'ajaigarh fort trail': 'Ajaigarh Fort',
  'mandlpatti peak': 'Kodagu district',
  'tea museum munnar': 'Tata Tea Museum',
  'alappuzha backwaters': 'Kerala backwaters',
  'kappil lake beach': 'Varkala Beach',
  'police bazar don bosco museum': 'Don Bosco Centre for Indigenous Cultures',
  'radhanagar beach swaraj dweep': 'Radhanagar Beach',
  bhojtal: 'Upper Lake (Bhopal)',
};

// Extra verified sub-attraction & landscape search terms for high-demand multi-trip destinations
const SUPPLEMENTAL_QUERIES = {
  'landscape:himalayas': ['Valley of Flowers National Park', 'Nanda Devi', 'Kinnaur Himalayas', 'Zanskar Range'],
  'valley of flowers national park': ['Nanda Devi', 'Kinnaur Himalayas', 'Spiti Valley mountains', 'Rohtang Pass'],
  desert: ['Thar Desert', 'Sam Sand Dunes', 'Khuri Desert Rajasthan', 'Rann of Kutch'],
  'thar desert': ['Sam Sand Dunes', 'Khuri Desert Rajasthan', 'Jaisalmer dunes', 'Rann of Kutch'],
  coast: ['Varkala Beach', 'Palolem Beach Goa', 'Radhanagar Beach', 'Marari Beach'],
  northeast: ['Living root bridge', 'Nohkalikai Falls', 'Tawang Monastery', 'Umiam Lake Shillong', 'Dawki'],
  'living root bridge': ['Nohkalikai Falls', 'Tawang Monastery', 'Umiam Lake Shillong', 'Dawki Umngot'],
  'culture-heritage': ['Konark Sun Temple', 'Fatehpur Sikri', 'Khajuraho Temples', 'Brihadisvara Temple'],
  'hawa mahal': ['Amber Fort', 'City Palace Jaipur', 'Jal Mahal', 'Jantar Mantar Jaipur'],
  jaipur: ['Amber Fort Jaipur', 'Jal Mahal Jaipur', 'City Palace Jaipur', 'Nahargarh Fort Jaipur'],
  pune: ['Shaniwar Wada', 'Aga Khan Palace', 'Sinhagad Fort', 'Pune skyline'],
  shillong: ['Umiam Lake Shillong', 'Elephant Falls Shillong', 'Laitlum Canyons', 'Ward Lake Shillong'],
  mahabaleshwar: ['Venna Lake Mahabaleshwar', 'Pratapgad Fort', 'Lingmala Waterfall', 'Arthur Seat Mahabaleshwar'],
  'spiti valley': ['Spiti Valley', 'Key Monastery Spiti', 'Tabo Monastery Spiti', 'Chandra Taal', 'Dhankar Monastery', 'Pin Valley National Park', 'Kibber Spiti', 'Langza Spiti'],
  spiti: ['Spiti Valley', 'Key Monastery Spiti', 'Tabo Monastery Spiti', 'Chandra Taal', 'Dhankar Monastery', 'Pin Valley National Park'],
  'key monastery': ['Key Monastery', 'Tabo Monastery', 'Chandra Taal', 'Dhankar Monastery', 'Spiti Valley'],
  lonavala: ['Lonavala', 'Rajmachi Fort', 'Karla Caves Maharashtra', 'Bhaja Caves Maharashtra', 'Lohagad Fort', 'Tiger Point Lonavala'],
  rajmachi: ['Rajmachi Fort', 'Lonavala hills', 'Lohagad Fort'],
  goa: ['Fort Aguada', 'Basilica of Bom Jesus', 'Palolem Beach', 'Chapora Fort', 'Dudhsagar Falls', 'Baga Beach'],
  'north goa': ['Fort Aguada', 'Chapora Fort', 'Anjuna Beach', 'Baga Beach', 'Basilica of Bom Jesus'],
  nainital: ['Nainital Lake', 'Naina Devi Temple Nainital', 'Bhimtal Lake', 'Sattal', 'Snow View Nainital'],
  bhubaneswar: ['Lingaraja Temple', 'Udayagiri and Khandagiri Caves', 'Mukteshvara Temple', 'Dhauli', 'Rajarani Temple'],
  kochi: ['Chinese fishing nets Fort Kochi', 'Mattancherry Palace', 'Paradesi Synagogue', 'St. Francis Church Kochi', 'Fort Kochi beach'],
  'chinese fishing nets': ['Chinese fishing nets Fort Kochi', 'Fort Kochi beach', 'Mattancherry Palace'],
  'rumi darwaza': ['Rumi Darwaza Lucknow', 'Rumi Darwaza gate'],
  'gateway of india': ['Gateway of India Mumbai', 'Gateway of India Apollo Bunder'],
  'kashi vishwanath temple': ['Kashi Vishwanath Temple', 'Varanasi ghats temple'],
  'assam state museum': ['Assam State Museum Guwahati', 'Guwahati Brahmaputra'],
  'umananda temple': ['Umananda Temple', 'Umananda Island Guwahati'],
  'paradesi synagogue': ['Paradesi Synagogue', 'Jew Town Kochi'],
  'mysore palace': ['Mysore Palace', 'Amba Vilas Palace'],
  manali: ['Hadimba Temple', 'Rohtang Pass', 'Atal Tunnel', 'Old Manali', 'Jogini Falls'],
  alleppey: ['Vembanad Lake', 'Kerala houseboat Alappuzha', 'Marari Beach', 'Kuttanad'],
  rishikesh: ['Ram Jhula', 'Triveni Ghat', 'Parmarth Niketan', 'Beatles Ashram', 'Neer Garh Waterfall'],
  leh: ['Thiksey Monastery', 'Shanti Stupa Leh', 'Magnetic Hill Ladakh', 'Hall of Fame Leh'],
  indore: ['Rajwada Indore', 'Lal Bagh Palace Indore', 'Kanch Mandir Indore', 'Patalpani Waterfall'],
  delhi: ['Red Fort', 'Qutub Minar', 'Humayun Tomb', 'Lotus Temple', 'Akshardham Delhi', 'Agrasen ki Baoli'],
  coorg: ['Abbey Falls', 'Raja Seat', 'Dubare Elephant Camp', 'Talakaveri', 'Namdroling Monastery'],
  darjeeling: ['Tiger Hill Darjeeling', 'Batasia Loop', 'Peace Pagoda Darjeeling', 'Darjeeling tea garden'],
  jaisalmer: ['Patwon Ki Haveli', 'Gadisar Lake', 'Sam Sand Dunes', 'Bada Bagh'],
  gokarna: ['Om Beach Gokarna', 'Kudle Beach', 'Mirjan Fort', 'Half Moon Beach Gokarna', 'Mahabaleshwar Temple Gokarna'],
  kaziranga: ['Kaziranga National Park', 'Indian rhinoceros Kaziranga', 'Kaziranga elephant', 'Brahmaputra River Assam'],
  ranthambore: ['Ranthambore National Park', 'Jogi Mahal', 'Padam Talao', 'Royal Bengal Tiger Ranthambore'],
  sundarbans: ['Sundarbans', 'Sajnekhali Wildlife Sanctuary', 'Mangrove Sundarbans'],
  srinagar: ['Shalimar Bagh Srinagar', 'Nishat Bagh', 'Pari Mahal', 'Chashma Shahi', 'Hazratbal Shrine'],
  meghalaya: ['Nongriat', 'Umiam Lake', 'Dawki', 'Krang Suri Falls', 'Laitlum Canyons'],
  bhutan: ['Paro Taktsang', 'Punakha Dzong', 'Thimphu', 'Dochula Pass', 'Buddha Dordenma', 'Tashichho Dzong'],
  'paro taktsang': ['Paro Taktsang', 'Punakha Dzong', 'Dochula Pass', 'Buddha Dordenma', 'Tashichho Dzong', 'Thimphu'],
  'top station viewpoint': 'Top Station',
  'gobindgarh fort': 'Gobindgarh Fort',
  'rk beach': 'RK Beach',
  'jakhu temple': 'Jakhu Temple',
  'jakhoo temple': 'Jakhu Temple',
  'hidimba devi temple': 'Hidimba Devi Temple',
  'hadimba devi temple': 'Hidimba Devi Temple',
  'namgyal monastery': 'Namgyal Monastery',
  'mughal gardens': 'Shalimar Bagh, Srinagar',
  'government botanical garden': 'Government Botanical Garden, Udagamandalam',
  'solang valley': ['Solang Valley', 'Solang Valley Manali', 'Solang Nala', 'Solang ski slope'],
  'taj mahal': ['Taj Mahal', 'Taj Mahal sunrise', 'Taj Mahal gardens', 'Taj Mahal Agra'],
  'agra fort': ['Agra Fort', 'Diwan-i-Aam Agra Fort', 'Jahangir Palace Agra Fort'],
  'amber fort': ['Amber Fort', 'Sheesh Mahal Amber Fort', 'Amer Fort Jaipur'],
  'city palace jaipur': ['City Palace Jaipur', 'Chandra Mahal Jaipur', 'Mubarak Mahal Jaipur'],
  'city palace udaipur': ['City Palace Udaipur', 'Lake Pichola City Palace'],
  'fort aguada': ['Fort Aguada', 'Aguada Lighthouse Goa'],
  'basilica of bom jesus': ['Basilica of Bom Jesus', 'Old Goa Basilica'],
  'dashashwamedh ghat': ['Dashashwamedh Ghat', 'Varanasi ghats morning'],
  'dal lake': ['Dal Lake Srinagar', 'Shikara Dal Lake', 'Char Chinar Dal Lake'],
  'victoria memorial': ['Victoria Memorial Kolkata', 'Victoria Memorial gardens'],
  'kamakhya temple': ['Kamakhya Temple', 'Nilachal Hill Guwahati'],
  'jagannath temple': ['Jagannath Temple Puri', 'Puri Jagannath'],
  'shree jagannath temple precinct': ['Jagannath Temple Puri', 'Puri Jagannath'],
  'qutub minar': ['Qutub Minar', 'Qutb Minar complex Delhi'],
  'mehrangarh fort': ['Mehrangarh Fort', 'Mehrangarh Jodhpur'],
  'patwon ki haveli': ['Patwon Ki Haveli', 'Patwa Haveli Jaisalmer'],
  'leh palace': ['Leh Palace', 'Leh Ladakh town view'],
  'shanti stupa': ['Shanti Stupa Leh', 'Leh Shanti Stupa sunset'],
  'lalbagh botanical garden': ['Lalbagh', 'Lalbagh Glass House Bengaluru'],
  'cubbon park': ['Cubbon Park', 'State Central Library Cubbon Park'],
  'bangalore palace': ['Bangalore Palace', 'Bengaluru Palace'],
  'namdroling monastery': ['Namdroling Monastery', 'Golden Temple Bylakuppe'],
  'umiam lake': ['Umiam Lake', 'Barapani Lake Shillong'],
  'nohkalikai falls': ['Nohkalikai Falls', 'Cherrapunji Nohkalikai'],
  'om beach': ['Om Beach Gokarna', 'Gokarna Om Beach'],
  'the ridge mall road': ['The Ridge Shimla', 'Christ Church Shimla', 'Mall Road Shimla'],
  'sri harmandir sahib golden temple': ['Golden Temple Amritsar', 'Harmandir Sahib Amrit Sarovar'],
  'upper lake': ['Upper Lake Bhopal', 'Bhojtal Bhopal'],
  'rajwada palace': ['Rajwada Indore', 'Rajwada Palace Indore'],
  sarnath: ['Dhamek Stupa', 'Sarnath ruins', 'Mulagandha Kuti Vihara'],
  'eravikulam national park': ['Eravikulam National Park', 'Nilgiri tahr Eravikulam', 'Munnar Rajamalai'],
  'neer garh waterfall': ['Neer Garh Waterfall', 'Rishikesh waterfall'],
  'alappuzha backwaters': ['Kerala backwaters Alappuzha', 'Houseboat Vembanad'],
  'raja s seat viewpoint': ['Raja Seat Madikeri', 'Coorg hills Madikeri'],
  'chandratal lake trail': ['Chandra Taal', 'Chandratal Spiti'],
  'rivers-valleys': ['Devprayag', 'Bhagirathi River', 'Alaknanda River', 'Zanskar Valley'],
};

const normKey = (s) => String(s || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

function haversineKm([lat1, lon1], [lat2, lon2]) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function batchPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const idx = cursor++;
      // eslint-disable-next-line no-await-in-loop -- polite sequential queue per pooled worker
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

async function resolveMultiTarget(item, maxPhotos = 8, queryCache = new Map()) {
  const { name, state = '', lat = null, lng = null, wikiTitleOverride = '' } = item;
  const nk = normKey(name);
  const locNk = normKey(item.locationName || '');
  const overrideTitle = wikiTitleOverride
    || (state && /tripura/i.test(state) && nk === 'udaipur' ? CANONICAL_WIKI_TITLES.udaipur_tripura : '')
    || (locNk ? CANONICAL_WIKI_TITLES[`${nk}::${locNk}`] || CANONICAL_WIKI_TITLES[`${nk} ${locNk}`] : '')
    || CANONICAL_WIKI_TITLES[nk]
    || CANONICAL_WIKI_TITLES[String(name).toLowerCase().trim()]
    || '';

  const cacheKey = `${normKey(overrideTitle || name)}::${normKey(state)}::${Number.isFinite(lat) ? lat.toFixed(1) : 'x'}`;
  let basePhotosPromise = queryCache.get(cacheKey);
  if (!basePhotosPromise) {
    basePhotosPromise = (async () => {
      const collected = [];
      const seenFps = new Set();
      const pushUnique = (rec) => {
        if (!rec?.url) return false;
        const fps = canonicalMediaKeys(rec);
        if (fps.some((fp) => seenFps.has(fp))) return false;
        for (const fp of fps) seenFps.add(fp);
        collected.push(rec);
        return true;
      };

      const cleanSearchName = String(name || '')
        .replace(/\([^)]*\)/g, ' ')
        .replace(/\b(excursions?|trails?|zone|area|precinct|promenade|crossing|range|living|fringe|corridor|heritage lanes|caves ferry)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim() || name;
      const placeCtx = item.locationName && normKey(item.locationName) !== nk ? item.locationName : state;
      const isAttractionTarget = String(item.key || '').startsWith('attraction:');

      const candidateTitles = [...new Set([
        overrideTitle,
        placeCtx ? `${cleanSearchName}, ${placeCtx}` : '',
        state ? `${cleanSearchName}, ${state}` : '',
        cleanSearchName,
        name,
      ].filter(Boolean))];

      const urls = [
        `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(candidateTitles.join('|'))}&redirects=1&prop=pageimages|description|info|coordinates&piprop=thumbnail|name&pithumbsize=960&inprop=url&format=json`,
      ];
      if (!isAttractionTarget && Number.isFinite(lat) && Number.isFinite(lng)) {
        urls.push(
          `https://en.wikipedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${lat}|${lng}&ggsradius=16000&ggslimit=18&prop=pageimages|description|info|coordinates&piprop=thumbnail|name&pithumbsize=960&inprop=url&format=json`,
        );
      } else {
        urls.push(
          `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(`${overrideTitle || cleanSearchName} ${placeCtx || ''} India`.trim())}&gsrlimit=8&prop=pageimages|description|info|coordinates&piprop=thumbnail|name&pithumbsize=960&inprop=url&format=json`,
        );
      }

      const fileQueue = [];
      const seenPageImages = new Set();
      for (let i = 0; i < urls.length; i += 1) {
        // eslint-disable-next-line no-await-in-loop -- ordered fallback queries (exact -> geosearch/search)
        const res = await fetchJson(urls[i], { timeoutMs: 8000, retries: 2 });
        if (!res.ok) continue;
        const pages = Object.values(res.data?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
        if (i === 0 && overrideTitle) {
          pages.sort((a, b) => {
            const aExact = normKey(a.title) === normKey(overrideTitle) ? 0 : 1;
            const bExact = normKey(b.title) === normKey(overrideTitle) ? 0 : 1;
            return aExact - bExact;
          });
        }
        for (const p of pages) {
          if (!p?.pageimage || seenPageImages.has(p.pageimage) || BAD_FILE_RE.test(p.pageimage)) continue;
          if (/kochi|fort_kochi|chinese fishing/i.test(`${nk} ${item.locationName || ''}`) && /ashtamudi|kollam/i.test(p.pageimage)) continue;
          if (BAD_DESC_RE.test(p.description || '')) continue;
          const pc = p.coordinates?.[0];
          if (!isAttractionTarget && Number.isFinite(lat) && Number.isFinite(lng) && pc && Number.isFinite(pc.lat) && Number.isFinite(pc.lon)) {
            const dist = haversineKm([lat, lng], [pc.lat, pc.lon]);
            if (dist > 45 && !overrideTitle) continue;
            if (dist > 140) continue;
          }
          if (i === 1 && !(Number.isFinite(lat) && Number.isFinite(lng)) && !hasDistinctiveMatch(cleanSearchName, p.title, p.pageimage) && !hasDistinctiveMatch(overrideTitle || name, p.title, p.pageimage)) {
            continue;
          }
          seenPageImages.add(p.pageimage);
          fileQueue.push({ file: p.pageimage, title: p.title, desc: p.description });
          if (fileQueue.length >= 6) break;
        }
      }

      // Fetch Commons metadata for Wikipedia pageimages in parallel
      const metaList = await Promise.all(
        fileQueue.map((q) => fetchCommonsImageInfo(q.file).then((m) => (m ? { ...m, _page: q } : null)).catch(() => null)),
      );
      for (const meta of metaList) {
        if (!meta?.url || !meta.url.includes('/thumb/')) continue;
        if (nk === 'jaipur' && /visakhapatnam/i.test(meta._page?.file || '')) continue;
        if (/kochi|fort_kochi|chinese fishing/i.test(`${nk} ${item.locationName || ''}`) && /ashtamudi|kollam/i.test(meta._page?.file || meta.url)) continue;
        const norm = normalizePhotoRecord({
          ...meta,
          locationName: item.locationName || name,
          attractionName: meta._page.title || item.attractionName || name,
          caption: meta._page.desc ? `${meta._page.title} (${meta._page.desc})` : meta._page.title,
        });
        pushUnique(norm);
        if (collected.length >= maxPhotos) break;
      }

      // Enrich further with Wikimedia Commons namespace=6 search (returns imageinfo + sha1 in one call)
      if (collected.length < maxPhotos) {
        const extraSubs = SUPPLEMENTAL_QUERIES[nk] || SUPPLEMENTAL_QUERIES[normKey(overrideTitle)] || [];
        const searchTerms = [...new Set([
          ...(overrideTitle && normKey(overrideTitle) !== nk ? [overrideTitle] : []),
          cleanSearchName,
          placeCtx ? `${cleanSearchName} ${placeCtx}` : '',
          `${overrideTitle || cleanSearchName} ${state}`.trim(),
          ...extraSubs,
        ].filter(Boolean))];
        for (const qTerm of searchTerms) {
          if (collected.length >= maxPhotos) break;
          // eslint-disable-next-line no-await-in-loop -- fallback Commons search query
          const commonsRes = await fetchJson(
            `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(qTerm)}&gsrlimit=20&prop=imageinfo&iiprop=url|extmetadata|mime|size|sha1&iiurlwidth=960&format=json`,
            { timeoutMs: 8000, retries: 2 },
          );
          if (!commonsRes.ok) continue;
          const pages = Object.values(commonsRes.data?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
          for (const cp of pages) {
            if (collected.length >= maxPhotos) break;
            const title = String(cp.title || '').replace(/^File:/i, '');
            if (!title || BAD_FILE_RE.test(title)) continue;
            if (!hasDistinctiveMatch(qTerm, title) && !hasDistinctiveMatch(cleanSearchName, title) && !hasDistinctiveMatch(overrideTitle || name, title)) continue;
            const info = cp.imageinfo?.[0];
            if (!info?.thumburl || !/^image\/(jpeg|png|webp)$/i.test(info.mime || '')) continue;
            if (!info.thumburl.includes('/thumb/')) continue;
            if (nk === 'jaipur' && /visakhapatnam/i.test(title)) continue;
            if (/kochi|fort_kochi|chinese fishing/i.test(`${nk} ${item.locationName || ''}`) && /ashtamudi|kollam/i.test(title)) continue;
            const w = Number(info.thumbwidth || info.width || 0);
            const h = Number(info.thumbheight || info.height || 0);
            if (w < 500 || h < 300 || (w / Math.max(1, h)) < 0.78) continue;
            const meta = info.extmetadata || {};
            const norm = normalizePhotoRecord({
              url: info.thumburl,
              sourceUrl: info.descriptionurl || `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(title)}`,
              credit: cleanCredit(meta.Artist?.value, meta.Credit?.value),
              license: String(meta.LicenseShortName?.value || 'CC BY-SA').replace(/<[^>]+>/g, '').trim() || 'CC BY-SA',
              provider: 'wikimedia_commons',
              sha1: info.sha1 || '',
              width: w,
              height: h,
              locationName: item.locationName || name,
              attractionName: item.attractionName || overrideTitle || name,
              caption: `${item.attractionName || name}${state ? `, ${state}` : ''}`,
            });
            pushUnique(norm);
          }
        }
      }
      return collected;
    })();
    queryCache.set(cacheKey, basePhotosPromise);
  }

  const baseList = await basePhotosPromise;
  return baseList.slice(0, maxPhotos).map((p) => ({
    ...p,
    locationName: item.locationName || p.locationName || name,
    attractionName: p.attractionName || item.attractionName || name,
  }));
}

async function verifyThumbUrls(byKey, preVerifiedUrls = new Set()) {
  const uniqueUrls = [...new Set(Object.values(byKey).flat().map((x) => x.url))];
  const toCheck = uniqueUrls.filter((u) => !preVerifiedUrls.has(u));
  const statusMap = new Map([...preVerifiedUrls].map((u) => [u, true]));
  await batchPool(toCheck, 3, async (u) => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        // eslint-disable-next-line no-await-in-loop -- polite sequential HEAD check with 429 retry
        const r = await fetch(u, {
          method: 'HEAD',
          headers: { 'User-Agent': DEFAULT_USER_AGENT },
          signal: AbortSignal.timeout(8000),
        });
        if ((r.status === 429 || r.status >= 500) && attempt < 2) {
          // eslint-disable-next-line no-await-in-loop -- honor rate-limit backoff before retry
          await new Promise((res) => setTimeout(res, 1400 * (attempt + 1)));
          continue;
        }
        statusMap.set(u, r.status === 200);
        return;
      } catch {
        if (attempt < 2) {
          // eslint-disable-next-line no-await-in-loop -- brief backoff on transient network glitch
          await new Promise((res) => setTimeout(res, 1200));
        } else {
          statusMap.set(u, false);
        }
      }
    }
  });
  let dropped = 0;
  for (const [k, val] of Object.entries(byKey)) {
    const arr = Array.isArray(val) ? val : [val];
    const ok = arr.filter((item) => statusMap.get(item.url));
    if (!ok.length) {
      delete byKey[k];
      dropped += 1;
    } else {
      byKey[k] = Array.isArray(val) ? ok : ok[0];
    }
  }
  return { totalUniqueUrls: uniqueUrls.length, newlyChecked: toCheck.length, droppedKeys: dropped };
}

async function buildVerifiedPhotosCatalog() {
  const targets = [];
  const seenTargetKey = new Set();
  const addTarget = (key, spec) => {
    if (!key || seenTargetKey.has(key)) return;
    seenTargetKey.add(key);
    targets.push({ key, ...spec });
  };

  // 1. Landscapes
  for (const l of LANDSCAPES) {
    addTarget(`slug:landscape:${l.slug}`, {
      name: l.name,
      locationName: l.name,
      attractionName: l.name,
      wikiTitleOverride: CANONICAL_WIKI_TITLES[`landscape:${l.slug}`],
    });
  }

  // 2. Editorial Places & Landmarks (content/india.js)
  for (const p of [...CITIES, ...PLACES]) {
    addTarget(`slug:${p.slug}`, {
      name: p.name,
      state: p.state,
      lat: p.coordinates?.lat,
      lng: p.coordinates?.lng,
      locationName: p.name,
      attractionName: p.name,
    });
    addTarget(`place:${normKey(p.name)}`, {
      name: p.name,
      state: p.state,
      lat: p.coordinates?.lat,
      lng: p.coordinates?.lng,
      locationName: p.name,
      attractionName: p.name,
    });
    for (const lm of (p.landmarks || [])) {
      addTarget(`attraction:${normKey(lm.name)}::${normKey(p.name)}`, {
        name: lm.name,
        state: p.state,
        lat: p.coordinates?.lat,
        lng: p.coordinates?.lng,
        locationName: p.name,
        attractionName: lm.name,
      });
      addTarget(`attraction:${normKey(lm.name)}`, {
        name: lm.name,
        state: p.state,
        lat: p.coordinates?.lat,
        lng: p.coordinates?.lng,
        locationName: p.name,
        attractionName: lm.name,
      });
    }
  }

  // 3. TravelDestination Catalog + Starter Pack Destinations
  const starter = fs.existsSync(STARTER_PATH) ? JSON.parse(fs.readFileSync(STARTER_PATH, 'utf8')) : { destinations: [], attractions: [] };
  for (const d of INDIA_DESTINATIONS_CATALOG) {
    addTarget(`slug:${d.slug}`, {
      name: d.name,
      state: d.state,
      lat: d.lat,
      lng: d.lng,
      locationName: d.name,
      attractionName: d.name,
    });
    addTarget(`place:${normKey(d.name)}`, {
      name: d.name,
      state: d.state,
      lat: d.lat,
      lng: d.lng,
      locationName: d.name,
      attractionName: d.name,
    });
    for (const hl of (d.highlights || [])) {
      addTarget(`attraction:${normKey(hl)}::${normKey(d.name)}`, {
        name: hl,
        state: d.state,
        lat: d.lat,
        lng: d.lng,
        locationName: d.name,
        attractionName: hl,
      });
    }
  }
  for (const s of (starter.destinations || [])) {
    addTarget(`slug:${s.slug}`, {
      name: s.name,
      state: s.state,
      lat: s.lat,
      lng: s.lng,
      locationName: s.name,
      attractionName: s.name,
    });
    addTarget(`place:${normKey(s.name)}`, {
      name: s.name,
      state: s.state,
      lat: s.lat,
      lng: s.lng,
      locationName: s.name,
      attractionName: s.name,
    });
  }

  for (const a of (starter.attractions || [])) {
    addTarget(`attraction:${normKey(a.name)}::${normKey(a.destinationName)}`, {
      name: a.name,
      state: a.state || '',
      lat: a.lat,
      lng: a.lng,
      locationName: a.destinationName,
      attractionName: a.name,
    });
    addTarget(`attraction:${normKey(a.name)}`, {
      name: a.name,
      state: a.state || '',
      lat: a.lat,
      lng: a.lng,
      locationName: a.destinationName,
      attractionName: a.name,
    });
  }

  // 4. International demo trip places + curated trip stops
  const extraNamed = [
    { key: 'place:bali', name: 'Bali', state: 'Indonesia', lat: -8.5069, lng: 115.2625 },
    { key: 'attraction:ulun danu beratan temple::bali', name: 'Pura Ulun Danu Bratan', state: 'Bali', lat: -8.2752, lng: 115.1668, attractionName: 'Ulun Danu Beratan Temple' },
    { key: 'attraction:tanah lot::bali', name: 'Tanah Lot', state: 'Bali', lat: -8.6212, lng: 115.0868, attractionName: 'Tanah Lot Temple' },
    { key: 'attraction:tegallalang::bali', name: 'Tegallalang', state: 'Bali', lat: -8.4312, lng: 115.2792, attractionName: 'Tegallalang Rice Terraces' },
    { key: 'attraction:nusa penida::bali', name: 'Nusa Penida', state: 'Bali', lat: -8.7278, lng: 115.5444, attractionName: 'Nusa Penida' },
    { key: 'place:hanoi ha long bay', name: 'Ha Long Bay', state: 'Vietnam', lat: 20.9101, lng: 107.1839, attractionName: 'Ha Long Bay' },
    { key: 'attraction:hanoi::vietnam', name: 'Hoan Kiem Lake', state: 'Hanoi', lat: 21.0285, lng: 105.8542, attractionName: 'Hanoi Old Quarter & Hoan Kiem Lake' },
    { key: 'place:thimphu punakha paro', name: 'Paro Taktsang', state: 'Bhutan', lat: 27.4919, lng: 89.3635, attractionName: 'Paro Taktsang (Tiger’s Nest)' },
    { key: 'attraction:punakha dzong::bhutan', name: 'Punakha Dzong', state: 'Bhutan', lat: 27.5821, lng: 89.8631, attractionName: 'Punakha Dzong' },
    { key: 'attraction:thimphu::bhutan', name: 'Thimphu', state: 'Bhutan', lat: 27.4728, lng: 89.6390, attractionName: 'Thimphu' },
    { key: 'attraction:dochula pass::bhutan', name: 'Dochula Pass', state: 'Bhutan', lat: 27.4917, lng: 89.7497, attractionName: 'Dochula Pass' },
    { key: 'attraction:buddha dordenma::bhutan', name: 'Buddha Dordenma statue', state: 'Bhutan', lat: 27.4437, lng: 89.6453, attractionName: 'Buddha Dordenma' },
    { key: 'place:kedarkantha', name: 'Kedarkantha', state: 'Uttarakhand', lat: 31.0226, lng: 78.1722, attractionName: 'Kedarkantha Peak' },
    { key: 'place:sankri', name: 'Sankri', state: 'Uttarakhand', lat: 31.0764, lng: 78.1836, attractionName: 'Sankri Base Camp' },
    { key: 'place:bhubaneswar', name: 'Lingaraja Temple', state: 'Odisha', lat: 20.2382, lng: 85.8338, attractionName: 'Bhubaneswar' },
  ];
  for (const ex of extraNamed) addTarget(ex.key, ex);

  if (fs.existsSync(CURATED_PATH)) {
    const curated = JSON.parse(fs.readFileSync(CURATED_PATH, 'utf8'));
    for (const pkg of (curated.packages || [])) {
      const stateHint = (pkg.region || '').split('&')[0].trim();
      for (const st of (pkg.routeStops || [])) {
        addTarget(`stop:${normKey(st.name)}::${normKey(stateHint)}`, {
          name: st.name,
          state: stateHint,
          lat: st.lat,
          lng: st.lng,
          locationName: st.name,
          attractionName: st.name,
        });
        addTarget(`place:${normKey(st.name)}`, {
          name: st.name,
          state: stateHint,
          lat: st.lat,
          lng: st.lng,
          locationName: st.name,
          attractionName: st.name,
        });
      }
    }
  }

  const queryCache = new Map();
  const refreshAll = process.argv.includes('--fresh') || process.argv.includes('--expand');
  const existingCatalog = !process.argv.includes('--fresh') && fs.existsSync(CATALOG_PATH)
    ? JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'))
    : null;
  const byKey = existingCatalog?.byKey ? { ...existingCatalog.byKey } : {};
  // Strip any previously cached diagram/map/unscaled-429 entries so targetsToRun replaces them cleanly
  for (const [k, val] of Object.entries(byKey)) {
    const arr = Array.isArray(val) ? val : [val];
    const filtered = arr.filter((x) => x?.url
      && !BAD_FILE_RE.test(x.url)
      && !x.url.includes('thumbnail_unscaled')
      && !/\/\d+px-thumbnail\.jpg/i.test(x.url)
      && x.url.includes('/thumb/')
      && !(k.includes('jaipur') && /visakhapatnam/i.test(x.url))
      && !(k.includes('kochi') && /ashtamudi|kollam/i.test(x.url))
      && !(/^slug:landscape:himalayas/.test(k) && /annotated|landsat/i.test(x.url))
      && !(/kaziranga/.test(k) && /owlet/i.test(x.url))
      && !(/mahabaleshwar/.test(k) && /babbler|sunbird|grassbird|blackbird/i.test(x.url))
      && !(/bhubaneswar/.test(k) && /signboard|ticket_counter/i.test(x.url))
      && !(/mahabalipuram/.test(k) && /map_group/i.test(x.url))
      && !(/goa/.test(k) && /AMH-6577|bird's_eye/i.test(x.url)));
    if (filtered.length) byKey[k] = Array.isArray(val) ? filtered : filtered[0];
    else delete byKey[k];
  }
  const boostIcons = process.argv.includes('--boost-icons');
  const pruneBad = process.argv.includes('--prune-bad');
  const targetsToRun = targets.filter((t) => {
    if (refreshAll) return true;
    const nk = normKey(t.name);
    const ok = normKey(t.wikiTitleOverride || '');
    const cur = byKey[t.key];
    if (pruneBad) {
      return !cur || (Array.isArray(cur) && cur.length === 0);
    }
    if (boostIcons) {
      return Boolean((SUPPLEMENTAL_QUERIES[nk] || SUPPLEMENTAL_QUERIES[ok]) && (!Array.isArray(cur) || cur.length < 12));
    }
    if (SUPPLEMENTAL_QUERIES[nk] || SUPPLEMENTAL_QUERIES[ok] || t.key === 'slug:landscape:rivers-valleys') {
      return !Array.isArray(cur) || cur.length < 6;
    }
    const minLen = t.key.startsWith('attraction:') ? 4 : 2;
    return !cur || (Array.isArray(cur) ? cur.length < minLen : !cur.sha1);
  });
  console.log(`Resolving multi-photo pools (${targetsToRun.length} queries for ${targets.length} total catalog keys)...`);
  const resolved = await batchPool(targetsToRun, 2, async (t) => {
    const nk = normKey(t.name);
    const ok = normKey(t.wikiTitleOverride || '');
    const maxPhotos = (SUPPLEMENTAL_QUERIES[nk] || SUPPLEMENTAL_QUERIES[ok]) ? 14 : 8;
    const photos = await resolveMultiTarget(t, maxPhotos, queryCache).catch(() => []);
    return { key: t.key, photos };
  });
  for (const r of resolved) {
    if (r?.photos?.length) {
      byKey[r.key] = r.photos;
    }
  }

  const preVerifiedUrls = !process.argv.includes('--fresh') && existingCatalog?.byKey
    ? new Set(Object.values(existingCatalog.byKey).flat().map((x) => x?.url).filter(Boolean))
    : new Set();
  const verifyStats = await verifyThumbUrls(byKey, preVerifiedUrls);
  const out = {
    generatedAt: new Date().toISOString(),
    source: 'Wikimedia Commons & Wikipedia (verified HTTP-200)',
    stats: {
      targetsRequested: targets.length,
      targetsResolved: Object.keys(byKey).length,
      ...verifyStats,
    },
    byKey,
  };
  fs.mkdirSync(path.dirname(CATALOG_PATH), { recursive: true });
  fs.writeFileSync(CATALOG_PATH, `${JSON.stringify(out, null, 2)}\n`);
  console.log('Verified photo catalog written:', out.stats);
  return out;
}

if (require.main === module) {
  buildVerifiedPhotosCatalog().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { buildVerifiedPhotosCatalog };
