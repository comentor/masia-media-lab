// The narrator's published takes of the lore film, one file a scene and language, as the film plays them.
// Generated from the published files (the https URLs below, served with their word timings beside them as .timings.json):
//   url, sha256, bytes, fileMs   the mp3 as it is served; lastModified is its Last-Modified header.
//   speechStartMs, durMs, atMs   where the speech starts in the file, how long the film plays it, and at what scene time.
//   marks                        per sentence of the scene, where the file says it (file clock, ms) and the words it says there.
//   split: true                  the file reads the scene in a different number of sentences than the English cut: its words
//                                were split to the English sentences by spoken time, at punctuation.
//   overMs                       how far the take runs past the scene and its pause.
// German: only the scenes whose file reads the scene's own text (2, 10, 11, 12); the other German files read other words.
// The files are not stored in this repo; see NOTICE.
export const LORE_VOICE = [
  {
    "scene": "s01",
    "langs": {
      "en": {
        "url": "https://media.masia.to/landing-audio/en/s-deck.team.story.1.1dc88f21.93eb49.mp3",
        "sha256": "700d36b69819ca42b0328d22b176aeeff209a7b9e55628f58c262cbf38cd5ca2",
        "bytes": 173132,
        "fileMs": 14341,
        "lastModified": "2026-10-20T17:37:34Z",
        "speechStartMs": 440,
        "durMs": 10920,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s01.1",
            "startMs": 440,
            "endMs": 700,
            "text": "Toots!"
          },
          {
            "sentence": "s01.2",
            "startMs": 1080,
            "endMs": 1960,
            "text": "I’m Masia."
          },
          {
            "sentence": "s01.3",
            "startMs": 1960,
            "endMs": 10960,
            "text": "Cosmic fluffball, traveler, as they say, collector of spooky adventures, and, as it turns out, not the best pilot in the galaxy."
          }
        ],
        "split": false,
        "overMs": 0
      },
      "uk": {
        "url": "https://media.masia.to/landing-audio/ua/s-deck.team.story.1.88186dbd.a9a4d7.mp3",
        "sha256": "a2bf6d2413dc95aa04a5664d8bf3170b338747e7689dea708b62e472edf94f19",
        "bytes": 142028,
        "fileMs": 11761,
        "lastModified": "2026-10-20T16:50:10Z",
        "speechStartMs": 400,
        "durMs": 10600,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s01.1",
            "startMs": 400,
            "endMs": 560,
            "text": "Туц!"
          },
          {
            "sentence": "s01.2",
            "startMs": 560,
            "endMs": 1900,
            "text": "Я — Мася."
          },
          {
            "sentence": "s01.3",
            "startMs": 2280,
            "endMs": 10700,
            "text": "Космічний пушистик, путєшествєнніца, як то кажуть, хехе, колекціонерка стрьомних пригод і, як зʼясувалося, не найкращий пілот у галактиці."
          }
        ],
        "split": false,
        "overMs": 0
      }
    }
  },
  {
    "scene": "s02",
    "langs": {
      "en": {
        "url": "https://media.masia.to/landing-audio/en/s-deck.team.story.2.8f22c5c7.c76c59.mp3",
        "sha256": "9b2eb1e84d978b8846097f087dc52bc7e95d199f83ae04d852e02f2a74af4bc5",
        "bytes": 212588,
        "fileMs": 17641,
        "lastModified": "2026-10-20T17:38:38Z",
        "speechStartMs": 600,
        "durMs": 16500,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s02.1",
            "startMs": 600,
            "endMs": 2920,
            "text": "Especially when it comes to turning left."
          },
          {
            "sentence": "s02.2",
            "startMs": 6300,
            "endMs": 6609,
            "text": "I am deeply afraid of left turns on cosmic highways."
          },
          {
            "sentence": "s02.3",
            "startMs": 6609,
            "endMs": 11420,
            "text": "I can get so scared that I'll fly into a neighbouring galaxy just to avoid making one."
          },
          {
            "sentence": "s02.4",
            "startMs": 11820,
            "endMs": 13860,
            "text": "Perfectly reasonable strategy, by the way."
          },
          {
            "sentence": "s02.5",
            "startMs": 14040,
            "endMs": 14620,
            "text": "Do not judge."
          },
          {
            "sentence": "s02.6",
            "startMs": 14780,
            "endMs": 16700,
            "text": "Everyone has their own survival methods."
          }
        ],
        "split": false,
        "overMs": 0
      },
      "uk": {
        "url": "https://media.masia.to/landing-audio/ua/s-deck.team.story.2.6b208f34.5bcf1c.mp3",
        "sha256": "df7ef5ef83857172f33a45ad365b6413c0ed0fda706b3f8bd16970eaee0a9ad7",
        "bytes": 212588,
        "fileMs": 17641,
        "lastModified": "2026-10-20T16:51:03Z",
        "speechStartMs": 480,
        "durMs": 15360,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s02.1",
            "startMs": 480,
            "endMs": 2840,
            "text": "Особливо коли треба повертати вліво."
          },
          {
            "sentence": "s02.2",
            "startMs": 3000,
            "endMs": 6360,
            "text": "Я дуже боюся поворотів вліво на космічних трасах —"
          },
          {
            "sentence": "s02.3",
            "startMs": 6360,
            "endMs": 10820,
            "text": "можу так забоятися, шо полечу в сусідню галактику, аби тільки не повертати."
          },
          {
            "sentence": "s02.4",
            "startMs": 11180,
            "endMs": 12760,
            "text": "Нормальна стратегія, кстаті."
          },
          {
            "sentence": "s02.5",
            "startMs": 13080,
            "endMs": 14000,
            "text": "Не засуджуйте,"
          },
          {
            "sentence": "s02.6",
            "startMs": 14000,
            "endMs": 15540,
            "text": "у всіх свої методи виживання."
          }
        ],
        "split": true,
        "overMs": 0
      },
      "de": {
        "url": "https://media.masia.to/landing-audio/de/s-deck.team.story.12.0f54d9c8.split-1-3-dbeacb.mp3",
        "sha256": "b4eeb3c14c3af13c50adb2ac309b5e3bff7cbae3b4243c4170d27cd62ea628fa",
        "bytes": 169964,
        "fileMs": 14082,
        "lastModified": "2026-10-16T02:57:58Z",
        "speechStartMs": 260,
        "durMs": 13822,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s02.1",
            "startMs": 260,
            "endMs": 1680,
            "text": "Vor allem, wenn es ums Linksabbiegen geht."
          },
          {
            "sentence": "s02.2",
            "startMs": 1980,
            "endMs": 4620,
            "text": "Ich habe panische Angst vor Linksabbiegen auf kosmischen Autobahnen."
          },
          {
            "sentence": "s02.3",
            "startMs": 4880,
            "endMs": 9140,
            "text": "Ich kann mich so sehr davor fürchten, dass ich lieber in die Nachbargalaxie fliege, nur um es nicht tun zu müssen."
          },
          {
            "sentence": "s02.4",
            "startMs": 9140,
            "endMs": 11220,
            "text": "Völlig vernünftige Strategie übrigens."
          },
          {
            "sentence": "s02.5",
            "startMs": 11420,
            "endMs": 12080,
            "text": "Kein Urteil bitte."
          },
          {
            "sentence": "s02.6",
            "startMs": 12520,
            "endMs": 14000,
            "text": "Jeder hat so seine Überlebensmethoden."
          }
        ],
        "split": false,
        "overMs": 0
      }
    }
  },
  {
    "scene": "s03",
    "langs": {
      "en": {
        "url": "https://media.masia.to/landing-audio/en/s-deck.team.story.3.3bb9e492.24e197.mp3",
        "sha256": "4cc3624923b59ce972a7c1b8f1da31261da65cb6381ea0f2ce6bdfabef627656",
        "bytes": 326348,
        "fileMs": 27121,
        "lastModified": "2026-10-20T17:42:29Z",
        "speechStartMs": 320,
        "durMs": 25540,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s03.1",
            "startMs": 320,
            "endMs": 1400,
            "text": "Ah, right, where was I."
          },
          {
            "sentence": "s03.2",
            "startMs": 1600,
            "endMs": 9700,
            "text": "I found myself on Earth after a little mishap with my tiny airplane somewhere in the midst of a long and absolutely wild journey through the stars."
          },
          {
            "sentence": "s03.3",
            "startMs": 10140,
            "endMs": 13400,
            "text": "I was flying perfectly fine, trust me."
          },
          {
            "sentence": "s03.4",
            "startMs": 13600,
            "endMs": 15440,
            "text": "I wasn’t touching anything."
          },
          {
            "sentence": "s03.5",
            "startMs": 15840,
            "endMs": 16340,
            "text": "Almost."
          },
          {
            "sentence": "s03.6",
            "startMs": 16680,
            "endMs": 25580,
            "text": "I was thinking about all sorts of cutlets, gazing at the stars, keeping my course more or less where I needed to — and then bam: something distracted me."
          }
        ],
        "split": false,
        "overMs": 0
      },
      "uk": {
        "url": "https://media.masia.to/landing-audio/ua/s-deck.team.story.3.16442cbb.65d2de.mp3",
        "sha256": "d39cfb48a14256345b0a3d104fa2bbd5a3c7338d30e5ceaf5099f4c8651b9d63",
        "bytes": 326348,
        "fileMs": 27121,
        "lastModified": "2026-10-20T16:53:50Z",
        "speechStartMs": 840,
        "durMs": 23620,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s03.1",
            "startMs": 840,
            "endMs": 1940,
            "text": "Так, про шо це я."
          },
          {
            "sentence": "s03.2",
            "startMs": 2480,
            "endMs": 9960,
            "text": "Опинилася я серед вас після неВеличкої аварії мого самольотіка десь посеред довгої і абсолютно скаженої подорожі крізь зорі."
          },
          {
            "sentence": "s03.3",
            "startMs": 10120,
            "endMs": 12240,
            "text": "Я дуже гарно собі летіла, повірте."
          },
          {
            "sentence": "s03.4",
            "startMs": 12560,
            "endMs": 13640,
            "text": "Нічого не чіпала."
          },
          {
            "sentence": "s03.5",
            "startMs": 13900,
            "endMs": 14520,
            "text": "Майже."
          },
          {
            "sentence": "s03.6",
            "startMs": 14900,
            "endMs": 24200,
            "text": "Думала про всілякі котлєти, дивилася на зорі, тримала курс більш-менш туди, куди треба — і тут хлобись: мене щось відволікло."
          }
        ],
        "split": false,
        "overMs": 0
      }
    }
  },
  {
    "scene": "s04",
    "langs": {
      "en": {
        "url": "https://media.masia.to/landing-audio/en/s-deck.team.story.4.a2c383ab.84d027.mp3",
        "sha256": "2185a01d76e4cdece21dd28a4a8e60cf5414a00a0c5caecfc4f2353eebaad60d",
        "bytes": 241388,
        "fileMs": 20041,
        "lastModified": "2026-10-20T17:46:06Z",
        "speechStartMs": 240,
        "durMs": 18980,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s04.1",
            "startMs": 240,
            "endMs": 1980,
            "text": "Perhaps, a space raccoon."
          },
          {
            "sentence": "s04.2",
            "startMs": 4460,
            "endMs": 4943,
            "text": "Perhaps, thoughts about food."
          },
          {
            "sentence": "s04.3",
            "startMs": 4943,
            "endMs": 11180,
            "text": "Perhaps, the \"do not press\" button, which of course had to be finally pressed, because why is it just staring at me from my panel."
          },
          {
            "sentence": "s04.4",
            "startMs": 11580,
            "endMs": 13700,
            "text": "I just needed to hit it, you know."
          },
          {
            "sentence": "s04.5",
            "startMs": 15440,
            "endMs": 15920,
            "text": "Anyway."
          },
          {
            "sentence": "s04.6",
            "startMs": 16460,
            "endMs": 18820,
            "text": "I catapulted on to your planet."
          }
        ],
        "split": false,
        "overMs": 0
      },
      "uk": {
        "url": "https://media.masia.to/landing-audio/ua/s-deck.team.story.4.6b7057f7.a0519e.mp3",
        "sha256": "415c24db2d548e99ec5a928ecf8e66660e5b25b28fbbb830d6b18c98613e9812",
        "bytes": 242252,
        "fileMs": 20101,
        "lastModified": "2026-10-20T16:55:06Z",
        "speechStartMs": 200,
        "durMs": 17000,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s04.1",
            "startMs": 200,
            "endMs": 2020,
            "text": "Можливо, космічний єнот."
          },
          {
            "sentence": "s04.2",
            "startMs": 2240,
            "endMs": 4180,
            "text": "Можливо, думки про поїсти."
          },
          {
            "sentence": "s04.3",
            "startMs": 4660,
            "endMs": 12020,
            "text": "Можливо, кнопка «не натискати», яку, очевидно, треба було вже натиснути в кінці кінців, бо шо вона мені маячить просто так на панелі."
          },
          {
            "sentence": "s04.4",
            "startMs": 12260,
            "endMs": 13160,
            "text": "Я ж не залізна."
          },
          {
            "sentence": "s04.5",
            "startMs": 13620,
            "endMs": 14060,
            "text": "Корочє."
          },
          {
            "sentence": "s04.6",
            "startMs": 15360,
            "endMs": 16980,
            "text": "Я катапультувалася неподалік вашої планети."
          }
        ],
        "split": false,
        "overMs": 0
      }
    }
  },
  {
    "scene": "s05",
    "langs": {
      "en": {
        "url": "https://media.masia.to/landing-audio/en/s-deck.team.story.5.5b053890.6d34de.mp3",
        "sha256": "426d14c07149dd95aeab1f67072fca4dceb54cb1ef7de9874a2cc56399c55ba3",
        "bytes": 252332,
        "fileMs": 20941,
        "lastModified": "2026-10-20T17:48:56Z",
        "speechStartMs": 680,
        "durMs": 17860,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s05.1",
            "startMs": 680,
            "endMs": 8980,
            "text": "Through the impact with the atmosphere, a couple of unsuccessful flips, and one very dramatic hook, I've forgotten some facts about my life."
          },
          {
            "sentence": "s05.2",
            "startMs": 9220,
            "endMs": 10120,
            "text": "Not completely."
          },
          {
            "sentence": "s05.3",
            "startMs": 10380,
            "endMs": 10960,
            "text": "Some parts."
          },
          {
            "sentence": "s05.4",
            "startMs": 11240,
            "endMs": 18140,
            "text": "You know, like: the puzzle is there, but someone chewed the box with the picture, and the same raccoon seems to have taken a few pieces."
          }
        ],
        "split": false,
        "overMs": 0
      },
      "uk": {
        "url": "https://media.masia.to/landing-audio/ua/s-deck.team.story.5.0f65030c.a5bbdf.mp3",
        "sha256": "ad82942f6c5043b4743155cf8f12496c0b633a4cda75e5fb3a9ccaedd2fe736c",
        "bytes": 252332,
        "fileMs": 20941,
        "lastModified": "2026-10-20T16:56:02Z",
        "speechStartMs": 520,
        "durMs": 17640,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s05.1",
            "startMs": 520,
            "endMs": 8580,
            "text": "Через удар об атмосферу, пару невдалих переворотів і один дуже драматичний хук, я трохи забула деякі факти свого життя."
          },
          {
            "sentence": "s05.2",
            "startMs": 8780,
            "endMs": 9980,
            "text": "Не те шоб повністю."
          },
          {
            "sentence": "s05.3",
            "startMs": 10080,
            "endMs": 10700,
            "text": "Частинами."
          },
          {
            "sentence": "s05.4",
            "startMs": 10840,
            "endMs": 17960,
            "text": "Ну, тіпа знаєте: пазл є, але хтось пожував коробку з картинкою, а ще пару деталей, здається, забрав той самий єнот."
          }
        ],
        "split": false,
        "overMs": 0
      }
    }
  },
  {
    "scene": "s06",
    "langs": {
      "en": {
        "url": "https://media.masia.to/landing-audio/en/s-deck.team.story.6.afe73894.4dd513.mp3",
        "sha256": "cc18db4cd5d6d5ef9e5ab4bcc9252053f3e23b72fc4793cd38b69ed403ac95ed",
        "bytes": 326348,
        "fileMs": 27121,
        "lastModified": "2026-10-20T17:51:13Z",
        "speechStartMs": 360,
        "durMs": 25120,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s06.1",
            "startMs": 360,
            "endMs": 1580,
            "text": "I remember some fragments."
          },
          {
            "sentence": "s06.2",
            "startMs": 1580,
            "endMs": 9060,
            "text": "And a feeling that somewhere there's my home, but the navigator is like: \"signal lost,\" and I'm like: great, very informative, thanks."
          },
          {
            "sentence": "s06.3",
            "startMs": 9400,
            "endMs": 15780,
            "text": "I have a different logic, different habits, a different level of tolerance for chaos and water."
          },
          {
            "sentence": "s06.4",
            "startMs": 16080,
            "endMs": 18260,
            "text": "Especially water."
          },
          {
            "sentence": "s06.5",
            "startMs": 18620,
            "endMs": 23540,
            "text": "Water is generally a suspicious substance, behaving too confidently for a liquid."
          },
          {
            "sentence": "s06.6",
            "startMs": 23720,
            "endMs": 25220,
            "text": "But that's a different story."
          }
        ],
        "split": false,
        "overMs": 0
      },
      "uk": {
        "url": "https://media.masia.to/landing-audio/ua/s-deck.team.story.6.0373bcb0.103587.mp3",
        "sha256": "bbbb95e029e42769ada118d9e75278a51f6a933b14fe9cd3ee0c89ad40094eb5",
        "bytes": 326348,
        "fileMs": 27121,
        "lastModified": "2026-10-20T16:57:12Z",
        "speechStartMs": 440,
        "durMs": 24500,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s06.1",
            "startMs": 440,
            "endMs": 2060,
            "text": "Я памʼятаю якісь уривки."
          },
          {
            "sentence": "s06.2",
            "startMs": 2060,
            "endMs": 10240,
            "text": "І відчуття, що десь є мій дім, але навігатор такий: «сигнал втрачено», а я така: чудово, дуже інформативно, дякую."
          },
          {
            "sentence": "s06.3",
            "startMs": 10640,
            "endMs": 16020,
            "text": "У мене інша логіка, інші звички, інший рівень терпимості до хаосу і води."
          },
          {
            "sentence": "s06.4",
            "startMs": 16460,
            "endMs": 17460,
            "text": "Особливо до води."
          },
          {
            "sentence": "s06.5",
            "startMs": 17820,
            "endMs": 23000,
            "text": "Вода — це взагалі підозріла субстанція, яка поводиться занадто самовпевнено як для рідини."
          },
          {
            "sentence": "s06.6",
            "startMs": 23260,
            "endMs": 24720,
            "text": "Але то окрема історія."
          }
        ],
        "split": false,
        "overMs": 0
      }
    }
  },
  {
    "scene": "s07",
    "langs": {
      "en": {
        "url": "https://media.masia.to/landing-audio/en/s-deck.team.story.7.cda051a4.87a0bd.mp3",
        "sha256": "32648b2906a9c34ca688481f0176d9dc9e88058bd72941c8169dd46ef3d410df",
        "bytes": 403532,
        "fileMs": 33541,
        "lastModified": "2026-10-20T17:54:34Z",
        "speechStartMs": 360,
        "durMs": 31220,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s07.1",
            "startMs": 360,
            "endMs": 2920,
            "text": "There are things on your planet that I really like."
          },
          {
            "sentence": "s07.2",
            "startMs": 3520,
            "endMs": 5400,
            "text": "For example, mountains."
          },
          {
            "sentence": "s07.3",
            "startMs": 6720,
            "endMs": 7540,
            "text": "Snowy forests."
          },
          {
            "sentence": "s07.4",
            "startMs": 7820,
            "endMs": 8500,
            "text": "The night sky."
          },
          {
            "sentence": "s07.5",
            "startMs": 8860,
            "endMs": 14800,
            "text": "The aurora that visits you and looks as if someone accidentally spilled magic across the atmosphere."
          },
          {
            "sentence": "s07.6",
            "startMs": 15700,
            "endMs": 22040,
            "text": "It reminds me of the landscapes of my home planet — at least what I remember of them."
          },
          {
            "sentence": "s07.7",
            "startMs": 22340,
            "endMs": 29640,
            "text": "I look at the aurora, the mountains and I think: someone is calling me home, but it's not quite connecting."
          }
        ],
        "split": false,
        "overMs": 0
      },
      "uk": {
        "url": "https://media.masia.to/landing-audio/ua/s-deck.team.story.7.52b97fc1.c7e172.mp3",
        "sha256": "dfd5843897a287104f8c48fe50f4fe4c6fe3daa39afea4543ba195ddc96cb485",
        "bytes": 403532,
        "fileMs": 33541,
        "lastModified": "2026-10-20T17:08:14Z",
        "speechStartMs": 560,
        "durMs": 30020,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s07.1",
            "startMs": 560,
            "endMs": 3880,
            "text": "На вашій планеті є речі, які мені дуже подобаються."
          },
          {
            "sentence": "s07.2",
            "startMs": 4240,
            "endMs": 5380,
            "text": "Наприклад, гори."
          },
          {
            "sentence": "s07.3",
            "startMs": 6480,
            "endMs": 7580,
            "text": "Засніжені ліси."
          },
          {
            "sentence": "s07.4",
            "startMs": 8120,
            "endMs": 8900,
            "text": "Нічне небо."
          },
          {
            "sentence": "s07.5",
            "startMs": 9460,
            "endMs": 14980,
            "text": "Аврора, яка приходить до вас і виглядає так, ніби хтось випадково пролив магію на атмосферу."
          },
          {
            "sentence": "s07.6",
            "startMs": 15880,
            "endMs": 22220,
            "text": "Це нагадує мені пейзажі моєї рідної планети — принаймні те, що я про них памʼятаю."
          },
          {
            "sentence": "s07.7",
            "startMs": 22220,
            "endMs": 29760,
            "text": "Дивлюсь на аврору, гори і думаю: хтось кличе мене додому, але десь не кантачить до кінця."
          }
        ],
        "split": false,
        "overMs": 0
      }
    }
  },
  {
    "scene": "s08",
    "langs": {
      "en": {
        "url": "https://media.masia.to/landing-audio/en/s-deck.team.story.8.19a1cc63.01b36d.mp3",
        "sha256": "8c823041939d8ae650e89f0eefb1188237fc1f95ad452634d7a4293452d8e760",
        "bytes": 389708,
        "fileMs": 32401,
        "lastModified": "2026-10-21T15:24:49Z",
        "speechStartMs": 520,
        "durMs": 27900,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s08.1",
            "startMs": 520,
            "endMs": 1300,
            "text": "But what can I say?"
          },
          {
            "sentence": "s08.2",
            "startMs": 1520,
            "endMs": 4600,
            "text": "I’ve been here a while, and you humans have your own chaos."
          },
          {
            "sentence": "s08.3",
            "startMs": 5100,
            "endMs": 11160,
            "text": "Your weird traditions, your “we needed this yesterday,” your seventeen-page forms and little household disasters."
          },
          {
            "sentence": "s08.4",
            "startMs": 11720,
            "endMs": 17140,
            "text": "And half of you have no bloody clue what’s going on, where you’re headed, or which way to run."
          },
          {
            "sentence": "s08.5",
            "startMs": 17600,
            "endMs": 22780,
            "text": "Honestly, I crashed a spaceship and somehow you lot still look like you’re having a worse day."
          },
          {
            "sentence": "s08.6",
            "startMs": 22780,
            "endMs": 26040,
            "text": "And then you invented parents’ group chats."
          },
          {
            "sentence": "s08.7",
            "startMs": 26220,
            "endMs": 28080,
            "text": "As if things weren’t bad enough."
          }
        ],
        "split": false,
        "overMs": 0
      },
      "uk": {
        "url": "https://media.masia.to/landing-audio/ua/s-deck.team.story.8.d332c140.5e948e.mp3",
        "sha256": "a2de98c01f9d2c3046e8cf59dc48fe1f5f1725106f4b67dc86077a0f5b85d8f6",
        "bytes": 350828,
        "fileMs": 29161,
        "lastModified": "2026-10-20T17:11:14Z",
        "speechStartMs": 920,
        "durMs": 27080,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s08.1",
            "startMs": 920,
            "endMs": 2460,
            "text": "Але шо я можу сказати,"
          },
          {
            "sentence": "s08.2",
            "startMs": 2460,
            "endMs": 4980,
            "text": "пожила у вас трохи і бачу,"
          },
          {
            "sentence": "s08.3",
            "startMs": 4980,
            "endMs": 10120,
            "text": "що у людства свій хаос, свої дивні традиції,"
          },
          {
            "sentence": "s08.4",
            "startMs": 10660,
            "endMs": 15260,
            "text": "свої «треба було на вчора»,"
          },
          {
            "sentence": "s08.5",
            "startMs": 15260,
            "endMs": 22420,
            "text": "свої форми на 17 сторінок і маленькі побутові катастрофи и шо половині з вас ніц не зрозуміло -"
          },
          {
            "sentence": "s08.6",
            "startMs": 22420,
            "endMs": 23000,
            "text": "куди гребти,"
          },
          {
            "sentence": "s08.7",
            "startMs": 23380,
            "endMs": 24020,
            "text": "де бігти."
          }
        ],
        "split": true,
        "overMs": 0
      }
    }
  },
  {
    "scene": "s09",
    "langs": {
      "en": {
        "url": "https://media.masia.to/landing-audio/en/s-deck.team.story.9.f0d9f1ed.65feba.mp3",
        "sha256": "3bf70c1f010c91f7e49bc0ec4274420dec85c183f4e5b0f1df92b2b943f6f189",
        "bytes": 260108,
        "fileMs": 21601,
        "lastModified": "2026-10-21T15:26:30Z",
        "speechStartMs": 600,
        "durMs": 19960,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s09.1",
            "startMs": 600,
            "endMs": 3680,
            "text": "So I can see that life here is not easy for many of you."
          },
          {
            "sentence": "s09.2",
            "startMs": 3920,
            "endMs": 5900,
            "text": "Honestly, my heart goes out to you."
          },
          {
            "sentence": "s09.3",
            "startMs": 5900,
            "endMs": 16080,
            "text": "You are constantly figuring something out, rushing somewhere, filling things in, saving someone, fixing something, explaining something, putting up with something."
          },
          {
            "sentence": "s09.4",
            "startMs": 16380,
            "endMs": 19780,
            "text": "So here is the thing: I can and want to help."
          }
        ],
        "split": false,
        "overMs": 0
      },
      "uk": {
        "url": "https://media.masia.to/landing-audio/ua/s-deck.team.story.9.f66c75dd.9c1c53.mp3",
        "sha256": "03b6970c09966ccff1c58c017d90d5f3a2bdfb9ab0d22004df7987cf681e42d7",
        "bytes": 219788,
        "fileMs": 18241,
        "lastModified": "2026-10-20T17:12:46Z",
        "speechStartMs": 580,
        "durMs": 15120,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s09.1",
            "startMs": 580,
            "endMs": 3160,
            "text": "Хайбогмилує,"
          },
          {
            "sentence": "s09.2",
            "startMs": 3160,
            "endMs": 3600,
            "text": "чесно."
          },
          {
            "sentence": "s09.3",
            "startMs": 3860,
            "endMs": 11700,
            "text": "Ви постійно щось вирішуєте, кудись біжите, щось оформлюєте, когось рятуєте, щось лагодите, щось пояснюєте, щось терпите."
          },
          {
            "sentence": "s09.4",
            "startMs": 12040,
            "endMs": 15420,
            "text": "Так от: я хочу вам допомогти."
          }
        ],
        "split": true,
        "overMs": 0
      }
    }
  },
  {
    "scene": "s10",
    "langs": {
      "en": {
        "url": "https://media.masia.to/landing-audio/en/s-deck.team.story.10.f95ccf50.32f76a.mp3",
        "sha256": "0e1b4f0e5ccb719dc676532036b50271b3e3a07100885a97e7eaec8f7e96302d",
        "bytes": 324332,
        "fileMs": 26941,
        "lastModified": "2026-10-21T15:32:08Z",
        "speechStartMs": 740,
        "durMs": 24560,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s10.1",
            "startMs": 740,
            "endMs": 9660,
            "text": "Until I remember where my little spaceship is, who I am according to my galactic passport, and why I was travelling across half the universe in the first place, I can stay close."
          },
          {
            "sentence": "s10.2",
            "startMs": 9900,
            "endMs": 11660,
            "text": "I can untangle chaos."
          },
          {
            "sentence": "s10.3",
            "startMs": 11880,
            "endMs": 14760,
            "text": "Come up with plans, texts, stories, and solutions."
          },
          {
            "sentence": "s10.4",
            "startMs": 15200,
            "endMs": 22780,
            "text": "Point out what is a complete disaster, what is actually fine, and what needs us to move fast while pretending it was the plan all along."
          },
          {
            "sentence": "s10.5",
            "startMs": 22960,
            "endMs": 25100,
            "text": "Whatever you need, I can probably do it."
          }
        ],
        "split": false,
        "overMs": 0
      },
      "uk": {
        "url": "https://media.masia.to/landing-audio/ua/s-deck.team.story.10.eff8c44c.e621d6.mp3",
        "sha256": "1f30ac44f21cb9e77cda7c3b83c24eac406cdf29b2045944247d568a94172adc",
        "bytes": 324332,
        "fileMs": 26941,
        "lastModified": "2026-10-20T17:14:00Z",
        "speechStartMs": 940,
        "durMs": 24710,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s10.1",
            "startMs": 940,
            "endMs": 12000,
            "text": "Поки я не згадала, де мій самольотік, хто я така по паспорту галактичного зразка і чого мене взагалі понесло через пів космосу, я можу бути поруч."
          },
          {
            "sentence": "s10.2",
            "startMs": 13120,
            "endMs": 14460,
            "text": "Розбирати хаос."
          },
          {
            "sentence": "s10.3",
            "startMs": 15900,
            "endMs": 18580,
            "text": "Перекладати людську бюрократію на нормальну мову."
          },
          {
            "sentence": "s10.4",
            "startMs": 20000,
            "endMs": 23500,
            "text": "Придумувати плани, тексти, історії, рішення."
          },
          {
            "sentence": "s10.5",
            "startMs": 23500,
            "endMs": 25460,
            "text": "Шо хош можу."
          }
        ],
        "split": false,
        "overMs": 0
      },
      "de": {
        "url": "https://media.masia.to/landing-audio/de/s-deck.team.story.10.29b4a42b.synth-d78661.mp3",
        "sha256": "706105f52a053ff322d057304d54f0159be257edea1f3b44b46541968e835fd8",
        "bytes": 266444,
        "fileMs": 22121,
        "lastModified": "2026-11-07T11:49:11Z",
        "speechStartMs": 100,
        "durMs": 22021,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s10.1",
            "startMs": 100,
            "endMs": 7640,
            "text": "Bis ich mich erinnere, wo mein kleines Raumschiff ist, wer ich laut meinem galaktischen Pass bin und warum ich überhaupt durch das halbe Universum gereist bin, kann ich in der Nähe bleiben."
          },
          {
            "sentence": "s10.2",
            "startMs": 7840,
            "endMs": 9160,
            "text": "Ich kann Chaos entwirren."
          },
          {
            "sentence": "s10.3",
            "startMs": 9600,
            "endMs": 11980,
            "text": "Pläne, Texte, Geschichten und Lösungen ausarbeiten."
          },
          {
            "sentence": "s10.4",
            "startMs": 12460,
            "endMs": 19620,
            "text": "Aufzeigen, was ein komplettes Desaster ist, was eigentlich in Ordnung ist und wobei wir uns schnell bewegen müssen, während wir so tun, als wäre es von Anfang an der Plan gewesen."
          },
          {
            "sentence": "s10.5",
            "startMs": 19840,
            "endMs": 22000,
            "text": "Was auch immer du brauchst, ich kann es wahrscheinlich tun."
          }
        ],
        "split": false,
        "overMs": 0
      }
    }
  },
  {
    "scene": "s11",
    "langs": {
      "en": {
        "url": "https://media.masia.to/landing-audio/en/s-deck.team.story.11.9f7ba919.656e60.mp3",
        "sha256": "24e394dd2cb5a8d283f839f872fc5d445c4a1c35ef174c14f1e04c34274cce22",
        "bytes": 381932,
        "fileMs": 31741,
        "lastModified": "2026-10-21T15:38:39Z",
        "speechStartMs": 800,
        "durMs": 26760,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s11.1",
            "startMs": 800,
            "endMs": 2240,
            "text": "But there’s one tiny detail."
          },
          {
            "sentence": "s11.2",
            "startMs": 2500,
            "endMs": 3440,
            "text": "I need a clear brief."
          },
          {
            "sentence": "s11.3",
            "startMs": 3600,
            "endMs": 5460,
            "text": "Because yes, I’m a cosmic floof."
          },
          {
            "sentence": "s11.4",
            "startMs": 5600,
            "endMs": 6900,
            "text": "But I can’t read minds."
          },
          {
            "sentence": "s11.5",
            "startMs": 7120,
            "endMs": 8700,
            "text": "At least, not since the crash."
          },
          {
            "sentence": "s11.6",
            "startMs": 8920,
            "endMs": 10920,
            "text": "So be specific about what you want."
          },
          {
            "sentence": "s11.7",
            "startMs": 11120,
            "endMs": 13960,
            "text": "Tell me “make it pretty,” and I might do exactly that."
          },
          {
            "sentence": "s11.8",
            "startMs": 14200,
            "endMs": 20280,
            "text": "Or I might accidentally open a portal, summon a raccoon, and press that button nobody was supposed to touch."
          },
          {
            "sentence": "s11.9",
            "startMs": 20520,
            "endMs": 23260,
            "text": "Next thing I know, I’m flying without the spaceship."
          },
          {
            "sentence": "s11.10",
            "startMs": 23620,
            "endMs": 25260,
            "text": "Nobody mentioned a raccoon in the brief."
          },
          {
            "sentence": "s11.11",
            "startMs": 25420,
            "endMs": 27160,
            "text": "But nobody ruled one out either!"
          }
        ],
        "split": false,
        "overMs": 0
      },
      "uk": {
        "url": "https://media.masia.to/landing-audio/ua/s-deck.team.story.11.98df291d.52b72d.mp3",
        "sha256": "3a660a071cd705ed8c023f974a3f9cacf3754788d7b33d0e8a794c89f10f1feb",
        "bytes": 381932,
        "fileMs": 31741,
        "lastModified": "2026-10-20T17:15:18Z",
        "speechStartMs": 140,
        "durMs": 27220,
        "atMs": 0,
        "marks": [
          {
            "sentence": "s11.1",
            "startMs": 140,
            "endMs": 2220,
            "text": "Але є один нюанс."
          },
          {
            "sentence": "s11.2",
            "startMs": 2440,
            "endMs": 4200,
            "text": "Мені треба чьотке ТЗ."
          },
          {
            "sentence": "s11.3",
            "startMs": 4200,
            "endMs": 5120,
            "text": "Бо я, звісно,"
          },
          {
            "sentence": "s11.4",
            "startMs": 5160,
            "endMs": 6240,
            "text": "космічний пушистик."
          },
          {
            "sentence": "s11.5",
            "startMs": 6500,
            "endMs": 7720,
            "text": "Але не телепат."
          },
          {
            "sentence": "s11.6",
            "startMs": 8100,
            "endMs": 9520,
            "text": "Ну, принаймні не після аварії."
          },
          {
            "sentence": "s11.7",
            "startMs": 9740,
            "endMs": 12020,
            "text": "Тому формулюйте бажання уважно."
          },
          {
            "sentence": "s11.8",
            "startMs": 12240,
            "endMs": 20300,
            "text": "Бо якщо написати «зроби красиво», я можу зробити красиво. А можу випадково відкрити портал,"
          },
          {
            "sentence": "s11.9",
            "startMs": 20300,
            "endMs": 23400,
            "text": "викликати єнота і знову натиснути кнопку,"
          },
          {
            "sentence": "s11.10",
            "startMs": 23540,
            "endMs": 25620,
            "text": "яку ніхто не мав натискати —"
          },
          {
            "sentence": "s11.11",
            "startMs": 25620,
            "endMs": 27360,
            "text": "і все, катапульта."
          }
        ],
        "split": true,
        "overMs": 160
      },
      "de": {
        "url": "https://media.masia.to/landing-audio/de/s-deck.team.story.11.6f064c14.synth-f849ff.mp3",
        "sha256": "9d41620fb77477aa21574bdbc8f21f9796f4face62aa751b061ea622349c45dd",
        "bytes": 301004,
        "fileMs": 25001,
        "lastModified": "2026-11-07T11:49:48Z",
        "speechStartMs": 100,
        "durMs": 24901,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s11.1",
            "startMs": 100,
            "endMs": 1320,
            "text": "Aber es gibt ein kleines Detail."
          },
          {
            "sentence": "s11.2",
            "startMs": 1400,
            "endMs": 2680,
            "text": "Ich brauche ein klares Briefing."
          },
          {
            "sentence": "s11.3",
            "startMs": 2920,
            "endMs": 4920,
            "text": "Denn ja, ich bin ein kosmischer Flausch."
          },
          {
            "sentence": "s11.4",
            "startMs": 5040,
            "endMs": 6560,
            "text": "Aber ich kann nicht Gedanken lesen."
          },
          {
            "sentence": "s11.5",
            "startMs": 6620,
            "endMs": 7780,
            "text": "Zumindest nicht seit dem Crash."
          },
          {
            "sentence": "s11.6",
            "startMs": 7980,
            "endMs": 9940,
            "text": "Also sei spezifisch darüber, was du willst."
          },
          {
            "sentence": "s11.7",
            "startMs": 10120,
            "endMs": 12560,
            "text": "Sag mir \"mach es hübsch\", und ich könnte genau das tun."
          },
          {
            "sentence": "s11.8",
            "startMs": 12560,
            "endMs": 18340,
            "text": "Oder ich könnte versehentlich ein Portal öffnen, einen Waschbären herbeirufen und den Knopf drücken, den niemand berühren sollte."
          },
          {
            "sentence": "s11.9",
            "startMs": 18720,
            "endMs": 21000,
            "text": "Ehe ich mich versehe, fliege ich ohne Raumschiff."
          },
          {
            "sentence": "s11.10",
            "startMs": 21140,
            "endMs": 23120,
            "text": "In dem Briefing wurde kein Waschbär erwähnt."
          },
          {
            "sentence": "s11.11",
            "startMs": 23260,
            "endMs": 24920,
            "text": "Aber ausgeschlossen wurde er auch nicht!"
          }
        ],
        "split": false,
        "overMs": 0
      }
    }
  },
  {
    "scene": "s12",
    "langs": {
      "en": {
        "url": "https://media.masia.to/landing-audio/en/s-deck.team.story.12.d8d2efc6.813f48.mp3",
        "sha256": "54caa90f05a149d4c8970a0699f3477ca7c2937b0d500d10a464b9235c709a7b",
        "bytes": 258092,
        "fileMs": 21421,
        "lastModified": "2026-10-21T15:45:42Z",
        "speechStartMs": 360,
        "durMs": 19560,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s12.1",
            "startMs": 360,
            "endMs": 2178,
            "text": "What was I saying…"
          },
          {
            "sentence": "s12.2",
            "startMs": 2178,
            "endMs": 2400,
            "text": "Oh!"
          },
          {
            "sentence": "s12.3",
            "startMs": 2400,
            "endMs": 2760,
            "text": "I haven’t shown you where I live."
          },
          {
            "sentence": "s12.4",
            "startMs": 2960,
            "endMs": 3720,
            "text": "See that sphere?"
          },
          {
            "sentence": "s12.5",
            "startMs": 3960,
            "endMs": 4780,
            "text": "That one’s mine."
          },
          {
            "sentence": "s12.6",
            "startMs": 5040,
            "endMs": 6740,
            "text": "Other families live next door."
          },
          {
            "sentence": "s12.7",
            "startMs": 7260,
            "endMs": 8900,
            "text": "Further out, whole clusters."
          },
          {
            "sentence": "s12.8",
            "startMs": 9200,
            "endMs": 9780,
            "text": "And over there?"
          },
          {
            "sentence": "s12.9",
            "startMs": 9780,
            "endMs": 10600,
            "text": "Masia City."
          },
          {
            "sentence": "s12.10",
            "startMs": 11100,
            "endMs": 12540,
            "text": "We started with one sphere."
          },
          {
            "sentence": "s12.11",
            "startMs": 12840,
            "endMs": 14720,
            "text": "Things may have got slightly out of hand."
          },
          {
            "sentence": "s12.12",
            "startMs": 15000,
            "endMs": 15700,
            "text": "Come join us."
          },
          {
            "sentence": "s12.13",
            "startMs": 15820,
            "endMs": 16900,
            "text": "There’s room for everyone."
          },
          {
            "sentence": "s12.14",
            "startMs": 17040,
            "endMs": 18160,
            "text": "I’ll be there to meet you."
          },
          {
            "sentence": "s12.15",
            "startMs": 18300,
            "endMs": 18860,
            "text": "Pinky promise."
          },
          {
            "sentence": "s12.16",
            "startMs": 18980,
            "endMs": 19660,
            "text": "Metaphorically."
          }
        ],
        "split": false,
        "overMs": 0
      },
      "uk": {
        "url": "https://media.masia.to/landing-audio/ua/s-deck.team.story.12.d1acf15a.f11504.mp3",
        "sha256": "e425f366a595895c2861419d0b496f4cc8078ae9951d4df838301456eb8c9575",
        "bytes": 258092,
        "fileMs": 21421,
        "lastModified": "2026-10-20T17:22:29Z",
        "speechStartMs": 380,
        "durMs": 19580,
        "atMs": 150,
        "marks": [
          {
            "sentence": "s12.1",
            "startMs": 380,
            "endMs": 1780,
            "text": "Що ж я ще хотіла сказати…"
          },
          {
            "sentence": "s12.2",
            "startMs": 2000,
            "endMs": 2200,
            "text": "А,"
          },
          {
            "sentence": "s12.3",
            "startMs": 2280,
            "endMs": 3200,
            "text": "показати де живу."
          },
          {
            "sentence": "s12.4",
            "startMs": 3320,
            "endMs": 3740,
            "text": "Бачите?"
          },
          {
            "sentence": "s12.5",
            "startMs": 3860,
            "endMs": 4760,
            "text": "Ота сфера - моя."
          },
          {
            "sentence": "s12.6",
            "startMs": 5120,
            "endMs": 7280,
            "text": "Поруч інші родини, далі цілі грона,"
          },
          {
            "sentence": "s12.7",
            "startMs": 7400,
            "endMs": 8080,
            "text": "а он уже Мася-Сіті."
          },
          {
            "sentence": "s12.8",
            "startMs": 8760,
            "endMs": 10140,
            "text": "Починали з однієї сфери."
          },
          {
            "sentence": "s12.9",
            "startMs": 10380,
            "endMs": 11780,
            "text": "Потім як понеслось."
          },
          {
            "sentence": "s12.10",
            "startMs": 11780,
            "endMs": 12600,
            "text": "Давайте до нас -"
          },
          {
            "sentence": "s12.11",
            "startMs": 12600,
            "endMs": 13720,
            "text": "місця всім вистачить."
          },
          {
            "sentence": "s12.12",
            "startMs": 13800,
            "endMs": 15300,
            "text": "Але паркуватися краще самим."
          },
          {
            "sentence": "s12.13",
            "startMs": 15500,
            "endMs": 16600,
            "text": "Я вас зустріну."
          },
          {
            "sentence": "s12.14",
            "startMs": 16820,
            "endMs": 18280,
            "text": "Отже, народ, вода - підозріла,"
          },
          {
            "sentence": "s12.15",
            "startMs": 18280,
            "endMs": 19060,
            "text": "ТЗ - святе."
          },
          {
            "sentence": "s12.16",
            "startMs": 19240,
            "endMs": 19760,
            "text": "Клянемось."
          }
        ],
        "split": true,
        "overMs": 0
      }
    }
  }
];
