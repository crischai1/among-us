import { COLORS } from '../../../shared/colors';
import { MAX_CHAT_LENGTH } from '../../../shared/constants';
import type { Listener } from '../listen';

/** What a smart bot gets out of a line of chat, whoever (person or bot) typed it. Ids, never names. */
export type Heard =
  /** Points a finger. `witness`: claims to have seen it happen ('fake': saw them fake a task). */
  | { k: 'accuse'; who: string; witness: 'kill' | 'vent' | 'shift' | 'fake' | null; room?: string }
  /** Says someone is innocent. `scan`: because they saw the MedBay scan. */
  | { k: 'clear'; who: string; scan?: boolean }
  /** The speaker was with someone. */
  | { k: 'with'; who: string; room?: string }
  /** The speaker says someone they named as company was NOT with them. */
  | { k: 'notWith'; who: string }
  /** The speaker says someone was NOT in a room (usually one they said they were in). */
  | { k: 'notIn'; who: string; room: string }
  /** "It's red or blue", "if it's not red it's blue": one of these, without saying which. */
  | { k: 'either'; of: string[] }
  /** The speaker saw two other people together. */
  | { k: 'together'; a: string; b: string; room?: string }
  /** The speaker saw someone somewhere, without calling it suspicious. */
  | { k: 'saw'; who: string; room: string }
  /** Where the speaker was. `task` is a task name from TASK_DEFS. `before`: an earlier stop, not the last one. */
  | { k: 'self'; room?: string; task?: string; before?: boolean }
  /** Where the body was. */
  | { k: 'body'; room: string }
  /** "Where were you?" (null: everyone). */
  | { k: 'askWhere'; who: string | null }
  /** "Where was the body?" */
  | { k: 'askBody' }
  /** "Why X?", "any proof?" (null: whoever was accused last). */
  | { k: 'askWhy'; who: string | null }
  /** "Who is it?", "who do we vote?", "anyone sus?" */
  | { k: 'askWho' }
  /** "Did anyone see X?", "who was with X?" (null: "did you see anyone?"). `room`: "who was near elec?" */
  | { k: 'askSaw'; who: string | null; room?: string }
  /** "What task were you doing?" */
  | { k: 'askTask'; who: string | null }
  | { k: 'role'; role: 'engineer' | 'scientist' }
  /** Announces or asks for a vote. */
  | { k: 'vote'; who: string }
  | { k: 'skip' }
  /** "It was me", "im the impostor", "ok vote me": gives themselves up, joking or not. */
  | { k: 'confess' }
  /** "jk", "i made it up", "nvm": takes back what they said before. */
  | { k: 'takeBack' }
  /** "Yeah", "true", "same": backs up whoever spoke last. */
  | { k: 'agree' }
  | { k: 'disagree' };

export interface SmartListener extends Listener {
  /** Who the talk was last about, for "him", "they", "sus" without a name. */
  topic: string | null;
  /** Who said the previous line, for "you" and "liar". */
  previous: string | null;
}

/*
 * How it works: words become tokens (typos, slang and nicknames sorted out;
 * "@3" is a player, "#5" a room, "%7" a task), the line is cut into small
 * statements, and each statement is matched against the ways people say
 * things. What doesn't match means nothing.
 */

// ---- words ----

/** Every way people write a word, by the word the rest of this file uses. */
const SPELLINGS: Record<string, string> = {
  kill: 'killed kills killing killd kild murder murdered murders murdering stab stabbed stabs stabbing slayed merked offed',
  vent: 'vents vented venting ventd vnt',
  shift: 'shifted shifting shifts shapeshift shapeshifted shapeshifting shapeshifts morph morphed morphing morphs transformed',
  shifter: 'shapeshifter',
  fake: 'faked faking fakes faker fakin',
  sus: 'sussy suss suspicious susp sketchy shady weird weirdly strange fishy guilty susy suspect',
  imp: 'imposter impostor imposta impostors imposters imps killer traitor',
  lying: 'liar liars lied lyin capping cappin',
  lie: 'lies',
  safe: 'clear cleared clears clean innocent inno crew crewmate crewmates crewmember trustworthy',
  scan: 'scans scanned scanning scaned medscan',
  skip: 'skips skipping skipped skippin skiping skp skippy',
  vote: 'votes voting voted votin voteing',
  saw: 'see seen sees seeing spotted noticed watched witnessed passed met spot',
  said: 'say says saying claims claimed claiming claim told tells tell sayin',
  think: 'thinking thinks bet guess guessing reckon assume assuming suspecting feel feeling leaning thinkin',
  believe: 'believed believing believes',
  admit: 'admitted admits confess confessed confesses confessing',
  know: 'swear promise sure positive convinced certain telling knew knows',
  because: 'bc cuz cause cus coz bcuz becuz becasue bcz since bcs',
  found: 'find finding discovered foud',
  report: 'reported reports reporting reportd',
  dead: 'died dies die deceased',
  body: 'bodies corpse bodys',
  went: 'go goes gone heading headed walking walked walk run ran running runs moved moving came coming come enter entered entering leaving left leave exit exited exiting arrived ran jumped jump hopped hop popped crawled climbed emerged appeared used use using took',
  going: 'goin',
  doing: 'doin fixing fixed finishing finished completing completed',
  task: 'tasks tsk tsks',
  proof: 'evidence prove proofs reason reasons reasoning',
  everyone: 'everybody every1 yall evryone',
  anyone: 'any1 anybody ne1 anyones',
  someone: 'some1 somebody',
  nobody: 'noone no1',
  follow: 'following followed follows chasing chased chase stalking stalked tailing followin',
  frame: 'framing framed',
  blame: 'blaming blamed blames accusing accused accuses accuse',
  trust: 'trusting trusts',
  vouch: 'vouching vouches vouched',
  engineer: 'engi eng engie enginer engeneer',
  scientist: 'sci',
  not: 'nt',
  isnt: 'arent aint isn',
  wasnt: 'werent wernt wasn',
  dont: 'dnt donot',
  didnt: 'didn didint dint',
  cant: 'cannot cnt',
  havent: 'hasnt havnt hadnt',
  never: 'nvr neva',
  is: 'are r',
  was: 'wuz wass',
  where: 'wher whereabouts',
  who: 'whose',
  what: 'wat wut wht wot',
  why: 'whys y',
  you: 'u yu yourself ya',
  with: 'w wit wih wiht',
  and: 'n nd',
  he: 'she they him her them',
  his: 'their theirs hers',
  me: 'myself',
  location: 'loc',
  yes: 'yeah yea ye yep yup yh yeh yessir mhm yess yas yeahh',
  no: 'nah nope naw nahh noo',
  true: 'tru facts fact fax agreed agree exactly correct plusone ditto indeed',
  false: 'wrong untrue incorrect disagree bs',
  then: 'than afterwards',
  near: 'nearby beside around',
  outside: 'outdoors',
};
const SHORT: Record<string, string> = {
  im: 'i am', ive: 'i have', ill: 'i will', id: 'i would', imma: 'i', ima: 'i', youre: 'you are', youve: 'you have', hes: 'he is', shes: 'he is', theyre: 'he is', theyve: 'he have', its: 'it is', thats: 'that is', theres: 'there is',
  whos: 'who is', whats: 'what is', wheres: 'where is', whered: 'where did', whyd: 'why did', whatd: 'what did', whod: 'who did', wya: 'where you', wru: 'where you', wyd: 'what you doing', wbu: 'where you', lets: 'lets', ur: 'ur', idk: 'dunno', idek: 'dunno', couldve: 'could have', wouldve: 'would have', shouldve: 'should have', mightve: 'might have', mustve: 'must have',
  iirc: '', gotta: 'got to', tryna: 'trying to', weve: 'we have', dyou: 'do you', didja: 'did you', noway: 'no way', nocap: 'no cap', metoo: 'me too', nada: 'nothing', wdym: 'what', hows: 'how is', someones: 'someone is', everyones: 'everyone is', gimme: 'give me',
};
/** Words that change nothing. Dropped before looking at what a line says. */
const FILLER = new Set(`lol lmao lmfao rofl haha hahaha bro bruh brah guys guy man dude dudes fam tbh ngl like literally lit actually basically honestly frankly kinda sorta lowkey highkey really very super pretty rn now already again still just also even ever pls plz please well umm um uh uhh hmm hm hmmm oh ohh ah omg omfg wtf wth tf damn dang
def definitely defo surely clearly obviously obv totally fs forsure likely probably prob probs prolly maybe perhaps possibly mabye mayb hundred 100 percent the a an this right straight completely whole entire much too tho though ong istg fr frfr sir yo hey hi both seriously seems seem looks look af extremely bit so quite most entirely highly suddenly right quickly ofc course xd smh deadass hella mad only ok okay okk k alright quick real rly some been being acting wait standing stood sitting camping hanging chilling waiting hiding lurking over up`.split(/\s+/));
/** Ordinary words. Never read as a typo, and as somebody's name only where a name would fit. */
const ORDINARY = new Set(`admire admiral apparently suddenly nvm nvmd jk jkjk joke jokes joking kidding trolling mistake mistaken fond foul officer reporter scanner lied fault except besides mean meant about above across actual add after afk against ago agree all alone along always am any anything apart are area as ask asked asking at away awake back bad bar based be bear beat because before begin behind being believe below best better between big blank block blocks blow blown boat book boring boss bot bots bottom box boy boys brain break bring broke brother brow bug but button buy by call called calling calls camera can care case chance change chat cheat check checked checking child choose class clean close closed cold come comes cool copy could couldnt course crazy cut damage dark day deal did different do does dog done door doors down drink drop during each early easy eat egg eight either else end engine engines enough even evening every everything exact eye eyes face faced faces facing fact fading fair fall falling far fast fate feel few fight file fill fine first five fix floor food for forgot forget four free friend friends from front full fun funny game games garage gary gave get gets getting girl give given giving glad go god gone good got grab gram grand grass grave gravy great greek greet grid ground group grow guess guide half hall hallway hand happen happened hard has hate have having he head hear heard heart hello help her here him his hit hold home hope hot hour house how i idea if ill in info innocent inside instead into is it its job join joke keep keeps kept key keys kick kid kidding kids kind knew know knows lag laggy lame land lane large last late later laugh lead learn least leave left less let lets level life light lights like limb limit limp line lines link list listen lit little live lives living lobby lock locked log long looker looking looks lose loser losing loss lost lot loud love lover low lower luck lucky lunch made main make makes making map match matter may me mean means meet meeting mess met middle might mind mine minute miss missed mom money more morning most mouse move movie much mute my name need needs never new next nice night no nobody noise none noob normal not note nothing noticed now number numbers of off officer often old on once one ones only open opened opens or order other others our out outside own page paint part party pass past pay people person phone pick pile pine ping place plan plant plants play played player players playing pleas please point points pop power press pressed problem push put question quick quiet quit quite race random rather ready real really reason red remember rest ride right ring rise road rock role room rooms rope round rule rules run rush safe said same save saw say scared school score screen second seconds sec see seem seen self sell send sent server set seven shall she shield ship shipping shirt shoot shot should show shown shut sick side silent simple since sing sit six skill skin skit sleep slip slow small smart snip sock some someone something soon sorry sort sound space speak spam spawn speed spend spin spot stand start started stay stayed steal step stick still stop stopped story stuck stuff stupid such suck sun super sure sweet table take taken takes taking talk talking talks tall team tell ten test than thank thanks that the their them then there these they thing things think third this those though three threw throw time timer times tiny today together told tomorrow tonight too took top total touch toward towards town track train tree tried trip true truss try trying turn turned turns twice two type typing ugly under until up upon us use used user using vending very vibes view voice voter wait waited waiting walk walls want wanted wants war was wasted watch water way we weapon wear week weekend welcome well went were what whatever wheel when where which while whine whites who whole why wild will win winner winning wins wire wired wish with without woke woman won wont word words work working works world worse worst worth would write wrong yard year years yell yes yet you young your yours zero venting blame hello seconds single double both nine lag connection internet mic discord mobile keyboard laptop mouse lunch dinner class homework
skill hacker hack hacks cheater rigged unfair impossible annoying toxic mean rude trolling troll throwing sabotage sabotaged sabo reactors meltdown doors emergency cooldown meetings discussion crewmates everyone's group groups split alibi vitals log logs table corner corridor entrance exit upstairs downstairs map`.split(/\s+/));

const NOT = '(?:not|isnt|wasnt|dont|doesnt|didnt|cant|couldnt|never|havent|wont|wouldnt)';

/** Whole expressions, once single words are sorted out. */
const PHRASES: [RegExp, string | ((...m: string[]) => string)][] = [
  [/^ ((?:(?:and|so|but|wait|ok) )?(?:@\w+ )?)(?:has|have) (@\w+|you|he|anyone) (?=(?:vent|kill|fake|shift)(?: |$))/, ' $1did $2 '],
  [/ (did|do|does|was|were|is|can|could|would|has|have|will|had) not (?=[a-z@#%])/g, (_, v) => ` ${{ were: 'wasnt', has: 'havent', had: 'havent', can: 'cant', will: 'wont' }[v] ?? `${v}nt`} `],
  [/ were (?=(?:is|was|were|you|did|the) (?:you|he|@\S+|was|everyone|body|it)\b)/g, ' where '],
  [/ (that|this|dat|the) (guy|dude|person|kid|man|one|player|mf|fool) /g, ' he '],
  [/ (bro|dude|mans|buddy|homie|blud) (?=(is|was|vent|kill|shift|fake|sus|lying|said|scan) )/g, ' he '],
  [/ no (one|1) /g, ' nobody '], [/ any (one|1|body) /g, ' anyone '], [/ every (one|1|body) /g, ' everyone '],
  [/ (@\w+) and (@\w+) (?:cant|couldnt) both /g, ' either $1 or $2 '], [/ made up (?:being |was |is )?(?:with|near) me /g, ' lying , wasnt with me '],
  [/ (?:past|behind|towards|toward|at) (?:me|us)(?= )/g, ''], [/ (?:ITSNOT|not|wasnt) me /g, ' , '],
  [/ why (?:not|dont we|dont you|cant we) /g, ' lets '], [/ (?:wouldnt|wont|didnt|doesnt|never|cant) stop (?=follow)/g, ' '], [/ (?:havent|didnt|never|doesnt) (?:left|leave|went) (?:my side|me|us)(?= )/g, ' was with me'],
  [/ (?:got to|should|need to|needs to|has to|must) (?:go|went|die|leave)(?= (?:[,.]|$))/g, ' out'], [/ (?:defend|explain) (?:you|your|yourself)(?: self)? /g, ' your alibi '],
  [/ true with (?:what )?(?:@\w+|he|you)(?: said)?(?= )/g, ' true ,'], [/^( @\w+) said (?:he|everyone|us) (?=i |we )/g, '$1 , '], [/ said (?:me|us|everyone|he) (?=ITS |it |@|i |he |we )/g, ' said '],
  [/ (person|one|ones|people|he|someone|everyone|anyone) who (?!(?:is|was) it)/g, ' $1 '], [/ (?:pretend|pretended|pretending|pretends)(?: to)?(?: be)?(?: do| doing)? /g, ' fake '],
  [/ (@\w+|me) (?=@\w+ (?:@\w+ )*(and|or) (?:@\w+|me|i) )/g, ' $1 $2 '], [/ (?:less|least|barely|hardly) (?=sus|lying)/g, ' not '], [/ according to (@\w+) ,?/g, ' $1 said '],
  [/ nowhere (?:near|close to|around) /g, ' never near '],
  // Taking it back, and putting it right.
  [/ (everyone|all|nobody|anyone) but(?: for)? (?=@|he |me )/g, ' $1 except '], [/ i (?:had|have) (@\w+|he) (?:as|down as|for) (?:the )?(?:sus|imp|it) (?=but )/g, ' i thought $1 '],
  [/ i (?:just )?(?:change|changed|changing) my mind(?: about (?=@))?(?= )/g, ' TAKEBACK'], [/ i (?:got|get|mixed|mix|confused) (?:(?:them|he|you|those|both|the|two|names|colou?rs|people|it) ){0,3}(?:mixed up|up|confused|mixed) /g, ' TAKEBACK '],
  [/ that (?:is|was) me (?!who)/g, ' , '], [/ (?:i am )?(?:so )?sorry (@\w+) ,? ?(?=i |you |it (?:is|was)|that )/g, ' $1 , '],
  [/ (?:not|you|no|he|nobody|@\w+)(?: (?:is|are|just))* (?:kidding|joking|trolling) /g, ' '], [/ no (?:jokes?|joking|kidding) /g, ' '], [/(?<! be| stop| keep| always| is) (?:i am |i was )?(?:just )?(?:jk|jkjk|kidding|joking|trolling|messing (?:around|with you)|(?:it|that|this) (?:was|is) (?:just |all )?a (?:joke|prank)) /g, ' TAKEBACK '],
  [/ (?:nvm|nvmd|nevermind|never mind|false alarm|(?:scratch|ignore|disregard|forget) (?:it|that|this|me|what i said)|i take (?:it |that |this )?back(?: what i said)?) /g, ' TAKEBACK '],
  [/(?<!(?:@\w+|you|he|everyone|they) (?:think|said)| if) i (?:am|was|must be|might be) (?:so |completely |totally |just |probably |prob |clearly )?(?:false|mistaken|lying|tripping)(?= )/g, ' TAKEBACK'], [/(?<! am| do) i lying /g, ' TAKEBACK '], [/ i (?:just )?made (?:it|that|this|everything|all that)(?: all)? up /g, ' TAKEBACK '],
  [/ maybe (?:it isnt|it wasnt|not) (?=@|he )/g, ' TAKEBACK it isnt '], [/ maybe not (?=[,.]|$)/g, ' TAKEBACK '], [/ (?:sorry|my bad|my mistake|my fault|mb|oops) (?:, )?(?=(?:it isnt|it wasnt|not|wasnt) )/g, ' TAKEBACK '],
  [/ (?:made|making|makes|make)(?: (?:it|that|this|things|stuff|everything|all|shit|lies))* up /g, ' lying '], [/ (?:except|besides|other than|apart from|minus|excluding)(?: for)? (?=@|he |me )/g, ' except '],
  [/ (@\w+|he) was (?:the )?(?:last|only) (?:(?:one|person|player) )?to (?:saw|be with|be near|talk to) (@\w+|he) (?:alive )?/g, ' $1 was with $2 '],
  [/ i was (?:gonna|going to|about to) (?:said|vote) (@\w+|he) (?=but )/g, ' i thought $1 '], [/^ (?:(?:yes|ok|okay|fine|alright|damn|well|gg|ggs|lol|wow|dang) )*(?:you|everyone)(?: guys)? (?:got|caught) me (?=[,.]|$)/, ' CONFESS '], [/ (?:caught|catch) /g, ' saw '],
  // Not knowing.
  [/ (?:i |have |got |has |do |honestly )*(?:dunno|(?:dont|didnt) (?:really |even )?know|no (?:idea|clue|info)|not (?:too |really |100 |so |that )?(?:know|certain)|unsure|couldnt (?:said|tell)(?: you)?|need more info)(?= )/g, ' DUNNO'],
  // Asking for reasons.
  [/ how (?:do|did|does|would|can|could|is) (?:you|he|we)(?: even)? (?:know|so know|tell|said)(?: that| about| for know)?(?: it is| it was)? /g, ' why '],
  [/ (?:is |was )?you (?:really |100 |even )?know(?: about| that| of)?(?: it is)? (?=[?@.,h]| $|$)/g, ' why '],
  [/ (?:how come|based on what|on what basis|says who|said who|source|explain|what makes you think|what makes you said|how so)(?: that)?(?: it is)? /g, ' why '],
  [/ why (?:do|did|does|is|would)? ?you (?:think|said|know|so know)(?: that)?(?: it is| it was)? /g, ' why '],
  [/ (?:(?:there|is|with|without|got|have|has|i|we|you|still|zero|any|dont|but) ){0,4}(?:no|zero|0|without|dont have|dont have any) (?:hard |real |solid )?proof /g, ' NOPROOF '],
  [/ (?:i|we) (?:have|got|has) (?:the |hard |some )?proof /g, ' '],
  [/ (?:(?:do|does|did|have|has|got|any|you|your|ur|what|is|the|where|show|give|us|me|need|some|he|hard|real) ){0,6}proof(?: (?:on|of|for|that|it|is|about|against|or|anything|though)){0,4}(?= )/g, ' why'],
  [/ ur (?=(proof|alibi|task|vote|turn|story|location|room|role|name)\b)/g, ' your '], [/ ur /g, ' you are '], [/ are /g, ' is '], [/ (?:that is|it is|is) why /g, ' , THATSWHY , '], [/ no doubt /g, ' '],
  // Short answers.
  [/ (?:no|not) cap /g, ' true '], [/ (?:me (?:too|2|also)|same here) /g, ' true '], [/^ for (?:real|know) $/, ' true '], [/ for (?:real|know) /g, ' '], [/ (?:you|he|@\w+|that|this) is right(?= (?:[,.]|$))/g, ' true'], [/ [1-9]0{2,} /g, ' '], [/ big (?:true|w) /g, ' true '],
  [/ (?:aint |there is |isnt )?(?:no (?:way|chance|shot)|impossible|zero chance) (?:that |in hell |on earth )?/g, ' NOWAY '], [/ NOWAY i /g, ' i dont '], [/ NOWAY (?=@|he |it |that )/g, ' ITSNOT '], [/ (?:not|isnt|wasnt) (?:even |really )?(?:true|what happened) /g, ' NOTTRUE '],
  [/ (?:that )?(?:makes?|made) (?:perfect |total |a lot of |some )?sense /g, ' SENSE '],
  // How sure, and how long: neither changes what it says.
  [/ (?:the |this |that )?(?:whole|entire|full) (?:time|game|round|way|match|meeting) /g, ' '], [/ (?:all|this|last|that|every|one|next) (?:game|round|match|meeting|time|along)(?! i saw)(?= )/g, ' '],
  [/ (?:the )?(?:last|first)(?: time)? (?:i|we) saw /g, ' i saw '], [/ (?:i )?last saw /g, ' i saw '], [/ i saw it /g, ' SAWIT '],
  [/ (?:feel|feels|looks?|seems?|sounds?|looking|sounding|seeming)(?: to me)?(?: like)(?: that)? /g, ' think '],
  [/ (?:got|have|get|getting|gets|has|is|having) (?:(?:a|this|some|the|bad|strong|weird|huge) )*(?:think|vibes?|gut think)(?: (?:from|about|that|on|of))?(?= )/g, ' think'], [/ (@\w+|he) (?:has|got|have|get|gets) my vote /g, ' vote $1 '],
  [/ (?:my|the) (?:best |only |main |first |top )?(?:think|sus|money|read|suspect|pick|vibe|vibes|gut)(?: (?:is|was|goes|says?|said|on|for|to|would))+(?: be)?(?= )/g, ' think'],
  [/ (?:wouldnt|wont) be (?:surprised|shocked) if /g, ' think '],
  [/ (?:tried|trying|tries) to (?=(?:frame|blame|pin|act|hide|lie|get|said|look|throw)\b)/g, ' '],
  [/ (?:(?:has|have|had|got|is|needs|need|bound) )?(?:got to|has to|have to|had to|must|might|may|could|can only|should|would|gotta|need to|needs to)(?: have)? (?:be|been)(?= )/g, ' BE'],
  [/ (?:cant|couldnt|wont|wouldnt|shouldnt|might not|may not)(?: possibly| have| really)* (?:be|been)(?= )/g, ' CANTBE'],
  [/ (?:it|that) (?:isnt|wasnt|is not|is never|CANTBE|doesnt have to be|aint)(?= )/g, ' ITSNOT'], [/ (?:it|that) (?:is|was|BE)(?: always| all| gonna be)?(?= )/g, ' ITS'],
  [/ (?:no wait|wait no|no sorry|sorry no|(?:sorry |no |wait )?i (?:mean|meant)|correction)(?: ,)?(?: no)?(?: i (?:mean|meant))?(?= (?:ITS|ITSNOT|@|#|he|not) ?)/g, ' CORRECT'], [/ ([^ ]+) (?:no|actually|(?<=@\w+ )sorry) (?=(?:ITS (?:@|he )|vote @|@\w+ (?:[,.]|$)))/g, ' $1 CORRECT '],
  // Places around things.
  [/ in ?front(?: of)?(?: (?:my|me|us|everyone|all|you|he|@\w+|his|your))?(?: (?:own|very|face|eyes|screen|of|you|us))*(?= )/g, ' '],
  [/ kill by /g, ' KILLEDBY '], [/ (?:(?:right|just) )?(?:next to|close to|close by(?= [@#%a-z])|on top of|by|outside of|out of) (?=[@#%a-z])(?!(?:lol|lmao|lmfao|rofl|haha|hahaha|tbh|ngl|imo|btw|rn|fr|bro|bruh|though|tho|earlier|before|then|and|but|so) )/g, (m) => (/out of $/.test(m) && !/outside/.test(m) ? m : ' near ')],
  [/ close(?: by)?(?= (?:[,.?]|$))/g, ' THERE'], [/ close by (?!@|#|%|the |a |his |my |your )/g, ' THERE '],
  [/ (?:on|at|near|with|over)(?: (?:the|his|your|a|dead|@\w+))* body /g, ' ATBODY '], [/ dead body /g, ' body '],
  [/ (?:locations|locs|positions|whereabouts) /g, ' where everyone '], [/ believe (?=(?:@\w+|he|you) (?:[,.]|$|and|because|so|he|on))/g, ' trust '], [/ believe (?:in )?/g, ' think '],
  [/ still (?:in |alive |right )?(?:here|there|alive|in) /g, ' '], [/ (?:near|on|over|up|right|standing|sitting)? ?there /g, ' THERE '],
  // Vents: going through one is something, standing by one isn't.
  [/ (?:went|going|got|get|was|were|is|be|fly|flew|pop|came)(?=(?: (?:#\w+|the|a|that|of|to|from))* (?:out|in|into|inside|up|down|through|thru|off|from) )((?: (?:out|in|into|inside|up|down|through|thru|of|from|the|a|that|to|off|#\w+)){1,5}) vent(?= )/g, (_, w) => ` vent${(/#\w+/.exec(w) ?? [''])[0].replace(/^/, ' ').trimEnd()}`],
  [/ went (?:the |a |that |some )?vent /g, ' vent '], [/ (saw|hear|heard) (?:the |a |that |this )(?:#\w+ )?vent /g, ' $1 something '], [/ (?:near|on|at|in|the|a|that|this|to|of|from|any|no)(?: (?:the|a|that|this))? vent(?: (?:cleaning|spot|animation))?(?= )/g, ' '],
  [/ (?:turn|turned|turning|turns|change|changed|changes|changing|became|switched|swapped|disguised)(?: (?:back|as))? (?:in|into|to|in to|as)? ?(?=@|he |someone |another )/g, ' shift '], [/ shift (?:in|into|to|in to|back into|as) /g, ' shift '],
  [/ (?:and )?(?:the |his |task |my )*(?:bar|taskbar)(?: just)? (?:never|didnt|doesnt|wasnt|isnt|havent|not)(?: (?:even|move|moved|moving|go|went|going|up|change|changed|fill|filled|budge|rise|at|all|when|he|did|it|increase))*(?= )/g, ' fake'],
  [/ (?:the )?(?:task )?(?:bar|taskbar)(?: did)? (?:went|move|moved|moves|go|going|filled|jumped)(?: up)? /g, ' BARUP '], [/ (fake|BARUP) (?:when|after|as|once|while|for)(?: i saw)? (@\w+|he) /g, ' $2 $1 '],
  // Votes.
  [/ (?:get|kick|throw|send|eject|yeet|chuck|boot|toss|vote|remove|voting)(?: (?:out|off))? (@\w+|he|you) (?:out|off)(?= )/g, (_, w) => ` vote ${w}`], [/ (?:eject|yeet|kick|boot|get rid of|vote)(?: (?:out|off|for|on|against|to))* (?=@|he |you |skip )/g, ' vote '],
  [/ (?:my|all|our|put|your|the) votes? (?:is|goes|go|went|will|on|for|to|going)(?: (?:on|for|to|be|going))* (?=@|he |you )/g, ' vote '], [/ (?:my|our|the|your|put) vote (?=(?:on|is))/g, ' vote '], [/ (@\w+|he) (?:BE|should be|should get|deserves|deserve|gets|get)(?: the| our| your)? vote(?: (?:off|out))?(?= )/g, ' vote $1'], [/ vote (?:is )?on (?=@|he )/g, ' vote '],
  [/ self ?(?:report|vote)(?: it)? /g, ' SELFREPORT '],
  [/ (?:something|smth|somethin) ?(?:is|was|feels)? ?(?:off|up|wrong|sus|not adding up|dont add up)(?: about| with)? /g, ' sus of '], [/ (?:is|was) (?:kind of |a bit |so |way )?(?:off|funny|different|acting (?:funny|off|different|up|odd))(?= (?:[,.?]|$))/g, ' is sus'],
  [/ acting (?:funny|off|different|up|odd|nervous|scared|crazy|all) /g, ' sus '], [/ (?:kind|sort|type|lot|bit|kinda|out) of /g, ' '],
  [/ (?:have|has|had) been /g, ' was '], [/ (?:i |we )?(?:is |am |was |were )?(?:gonna|finna|bouta|about to|going to|trying to|want to|wanna) (?!#)/g, (m) => (/ (i|we) /.test(m) ? ` ${/ we /.test(m) ? 'we' : 'i'} ` : ' ')],
  [/ (?:ITSNOT|not) me /g, ' , '], [/ (?:to|for|with|about|of) (?:that|it)(?= )/g, ' '], [/ to me /g, ' '],
  [/ (?:before that|before this|beforehand|earlier|previously) /g, ' BEFORETHAT '], [/ after (?:that|this) /g, ' then '], [/ (?:and )?then (?:after )?/g, ' then '],
];

// ---- places and tasks ----

const ROOM_NAMES: Record<string, string> = {
  cafeteria: 'cafe caf caff cafateria cafetria canteen lunchroom', electrical: 'elec electric elect eletrical elc electricity', medbay: 'med medical medb med_bay medbey', navigation: 'nav navi navs', communications: 'comms coms comm communication',
  laboratory: 'lab labs', decontamination: 'decon decontam', o2: '02 oxygen oxy o_2', 'upper engine': 'upper top_engine upper_eng top_eng up_engine in_top', 'lower engine': 'lower bottom_engine lower_eng bottom_eng low_engine in_bottom bot_engine',
  reactor: 'react reac', security: 'sec cams cam cameras camera cam_room', weapons: 'weps wep weapon weaps', shields: 'shield', storage: 'stor storge store', admin: 'adm admn admin_table', 'specimen room': 'specimen spec specimens spec_room speci',
  'boiler room': 'boiler boilers', 'locker room': 'locker lockers', launchpad: 'launch launch_pad', greenhouse: 'green_house', balcony: 'balc', office: 'offices', dropship: 'drop_ship', outside: 'outdoors',
};
/** Task names by what people call them. Words after a "~" only count after "doing". */
const TASK_NAMES: Record<string, string> = {
  'Fix Wiring': 'wires wire wiring', 'Swipe Card': 'card_swipe swipe_card swiping_card swiping_my_card swipe swiping swiped ~card', 'Calibrate Distributor': 'calibrate calibrating calibrated calibration distributor', 'Divert Power': 'divert_power diverting_power divert diverting accept_diverted_power accept_power accepting_power accepting_diverted_power accepted_power diverted_power ~power',
  'Download Data': 'download_data upload_data downloading_data uploading_data download upload downloading uploading downloaded uploaded downloads uploads ~data', 'Align Engine Output': 'align_engine aligning_the_engine align_the_engine aligning_engine align aligning', 'Stabilize Steering': 'steering stabilizing', 'Fuel Engines': 'fuel fueling fuelling refueling gas',
  'Clear Asteroids': 'asteroids asteroid astroids shooting_asteroids', 'Empty Garbage': 'garbage trash chute emptying_the_garbage emptying_trash', 'Submit Scan': '', 'Start Reactor': 'simon_says simon start_reactor starting_reactor', 'Enter ID Code': 'id_code',
  'Run Diagnostics': 'diagnostics', 'Water Plants': 'water_plants watering_plants watering_the_plants retrieve_watering_can watering_can plants', 'Buy Beverage': 'drink beverage vending_machine vending', 'Measure Weather': 'weather', 'Sort Samples': 'samples', 'Assemble Artifact': 'artifact', 'Process Data': 'process_data processing_data',
  'Unlock Manifolds': 'manifolds manifold ~numbers', 'Clean O2 Filter': 'filter o2_filter ~leaves', 'Prime Shields': 'prime_shields priming_shields shield_task shields_task', 'Chart Course': 'chart_course charting_course charting chart', 'Insert Keys': '~keys my_keys', 'Scan Boarding Pass': 'boarding_pass',
  'Align Telescope': 'telescope aligning_telescope aligning_the_telescope align_the_telescope', 'Fill Canisters': 'canisters canister', 'Fix Weather Node': 'start_weather_node weather_node node', 'Monitor Tree': '~tree', 'Open Waterways': 'waterways', 'Reboot Wifi': 'wifi', 'Record Temperature': 'temperature temp', 'Repair Drill': 'drill', 'Replace Water Jug': 'fill_water_jug filling_the_water_jug water_jug jug', 'Store Artifacts': 'artifacts', 'Inspect Sample': 'sample',
};
const TASK_LIST = Object.keys(TASK_NAMES);
const SCAN_TASK = 'Submit Scan';

const COLOUR_NAMES: Record<string, string> = {
  red: 'rd', blue: 'blu bleu dark_blue', green: 'grn dark_green', pink: 'pnk', orange: 'orng ornge orang', yellow: 'yelow ylw yello yel', black: 'blk blak', white: 'wht wite whit', purple: 'purp prpl purpl', brown: 'brn', cyan: 'cian cyann light_blue', lime: 'light_green lime_green',
  maroon: 'dark_red', rose: 'light_pink', banana: 'nana', gray: 'grey', tan: '', coral: '',
};
const COLOUR_THINGS = new Set('wire wires light lights house team button alert room flag screen square color colour'.split(' '));

const flat = (s: string) => s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
const lookup = (o: Record<string, string>) => new Map(Object.entries(o).flatMap(([k, v]) => [[k, k] as const, ...v.split(' ').filter(Boolean).map((w) => [w, k] as const)]));
const SPELT = lookup(SPELLINGS);
/** Words worth recognising through a typo. */
const WORTH_FIXING = `killed killing vented venting shifted shapeshifted morphed faked faking lying imposter suspicious scanned scanning skipping voting voted trust engineer scientist wires asteroids garbage where found alibi location reactor electrical cafeteria storage security weapons
medbay navigation communications admin shields upper lower specimen boiler locker launchpad greenhouse balcony office dropship outside laboratory decontamination oxygen following everyone anyone innocent evidence because reported`.split(/\s+/);

interface Entry { words: string[]; token: string; name: boolean; /** Only after "doing". */ after?: boolean; /** The name as it's spelt, if it's also an ordinary word. */ exact?: string }
interface Lexicon { key: string; /** Players who share a name: "@same0" is one of the first lot. */ same: number[][]; first: Map<string, Entry[]>; loose: { word: string; as: string }[]; fixed: Map<string, string>; /** Where the camera screens are. */ cams: string | null }

const PLACES = new Set([ROOM_NAMES, TASK_NAMES].flatMap((o) => Object.entries(o).flatMap(([k, v]) => `${k.toLowerCase()} ${v}`.split(' ').filter((w) => /^\w+$/.test(w) && !w.includes('_')))));
const isOrdinary = (w: string) => ORDINARY.has(w) || PLACES.has(w) || SPELT.has(w) || w in SHORT || FILLER.has(w);
const PRONOUNS = new Set('i me my you u he she him her it they them we us who the a an this that what where'.split(' '));
const lexicons: Lexicon[] = [];

/** Everything that depends on who's playing and where. Worked out once per game, not per message. */
function lexicon(l: Listener): Lexicon {
  const key = `${l.players.map((p) => `${p.name}\u0001${p.color}`).join('\u0002')}\u0003${l.rooms.map((r) => r.name).join('\u0002')}`;
  const known = lexicons.find((x) => x.key === key);
  if (known) return known;
  const first = new Map<string, Entry[]>();
  const loose: Lexicon['loose'] = [];
  const same: number[][] = [];
  const add = (text: string, token: string, more: Partial<Entry> = {}) => {
    const words = split(text).map((w) => flat(w));
    if (!words.length || (first.get(words[0]) ?? []).some((e) => e.words.join(' ') === words.join(' ') && !!e.after === !!more.after && !e.exact)) return;
    first.set(words[0], [...(first.get(words[0]) ?? []), { words, token, name: false, ...more }].sort((a, b) => b.words.length - a.words.length || Number(b.name) - Number(a.name)));
  };
  l.players.forEach((p, i) => {
    const words = split(p.name).map(flat);
    if (!words.length) return;
    const plain = words.length === 1 && !isOrdinary(words[0]);
    const exact = plain || words.length > 1 || flat(words[0]) in COLOUR_NAMES ? undefined : split(p.name)[0];
    // Two Novas: which one is worked out from the rest of the line, or not at all.
    const twins = l.players.flatMap((q, j) => (split(q.name).map(flat).join(' ') === words.join(' ') ? [j] : []));
    if (twins.length > 1 && twins[0] === i) same.push(twins);
    // Two people called Red: "red" is the colour then.
    if (twins.length > 1 && words.join('') in COLOUR_NAMES) return;
    const token = twins.length > 1 ? `@same${same.findIndex((g) => g.includes(i))}` : `@${i}`;
    add(p.name, token, { name: true, exact });
    if (words.length > 1) add(words.join(''), token, { name: true });
    if (plain && words[0].length >= 5) loose.push({ word: words[0], as: words[0] });
  });
  // "Bob" for "xX_Bob_Xx", as long as there's only one Bob.
  const cores = l.players.map((p) => split(p.name).map(flat).flatMap((w) => [w, w.replace(/\d+$/, ''), w.replace(/^x+|x+$/g, '')]).filter((w) => /^\p{L}{3,}$/u.test(w) && !isOrdinary(w) && !(w in COLOUR_NAMES)));
  cores.forEach((c, i) => c.forEach((w) => !cores.some((o, j) => j !== i && o.includes(w)) && !same.some((g) => g.includes(i)) && !l.players.some((p) => flat(p.name) === w) && add(w, `@${i}`, { name: true })));
  l.players.forEach((p, i) => /^player\s?\d+$/i.test(p.name) && !same.some((g) => g.includes(i)) && add(`p${/\d+/.exec(p.name)![0]}`, `@${i}`, { name: true }));
  for (const [c, more] of Object.entries(COLOUR_NAMES)) {
    const i = l.players.findIndex((p) => flat(COLORS[p.color]?.name ?? '') === c);
    for (const w of [c, ...more.split(' ').filter(Boolean)]) add(w.replace('_', ' '), i < 0 ? '@x' : `@${i}`);
    if (i >= 0 && c.length > 3) loose.push({ word: c, as: c });
  }
  const here = new Map(l.rooms.map((r, i) => [flat(r.name), i] as const).reverse());
  for (const [r, more] of Object.entries(ROOM_NAMES)) for (const w of [r, ...more.split(' ')]) add(w.replace(/_/g, ' '), here.has(r) ? `#${here.get(r)}` : '#x');
  l.rooms.forEach((r, i) => add(r.name, `#${i}`));
  add('hallway', '#x');
  add('hall', '#x');
  TASK_LIST.forEach((t, i) => [t, ...TASK_NAMES[t].split(' ')].forEach((w) => w && add(w.replace(/_/g, ' ').replace('~', ''), `%${i}`, { after: w.startsWith('~') })));
  for (const w of WORTH_FIXING) loose.push({ word: w, as: w });
  const lex = { key, first, loose, same, fixed: new Map<string, string>(), cams: here.has('security') ? `#${here.get('security')}` : null };
  lexicons.unshift(lex);
  lexicons.length = Math.min(lexicons.length, 8);
  return lex;
}

const split = (s: string): string[] => s.normalize('NFKD').replace(/\p{M}+/gu, '').replace(/['’‘`´]/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];

/** Is `b` one slip of the finger away from `a` (two for long words)? */
function close(a: string, b: string): number {
  const max = Math.min(a.length, b.length) >= 8 ? 2 : 1;
  if (Math.abs(a.length - b.length) > max || a[0] !== b[0]) return 9;
  let [two, one]: number[][] = [[], Array.from({ length: b.length + 1 }, (_, i) => i)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(one[j] + 1, row[j - 1] + 1, one[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], two[j - 2] + 1);
    }
    [two, one] = [one, row];
  }
  return one[b.length] <= max ? one[b.length] : 9;
}

/** The word somebody meant: "vnted", "suuuus", "ornage". */
function fix(w: string, lex: Lexicon): string {
  const seen = lex.fixed.get(w);
  if (seen !== undefined) return seen;
  const knows = (x: string) => isOrdinary(x) || lex.first.get(x)?.some((e) => e.words.length === 1);
  let out = w;
  if (!knows(w)) {
    const short = [w.replace(/(\p{L})\1{2,}/gu, '$1$1'), w.replace(/(\p{L})\1+/gu, '$1')];
    const same = short.find((x) => x !== w && x.length > 1 && knows(x));
    if (same) out = same;
    else if (w.length >= 4 && w.length <= 16 && /^\p{L}+$/u.test(w)) {
      let best = 9;
      for (const c of lex.loose) {
        const d = close(w, c.word);
        if (d < best) [best, out] = [d, c.as];
      }
      // "reds", "rexs": belongs to them, or "red is".
      if (best > 0 && w.endsWith('s') && lex.first.get(w.slice(0, -1))?.some((e) => e.token[0] === '@' && e.words.length === 1)) out = w.slice(0, -1);
    } else if (w.endsWith('s') && lex.first.get(w.slice(0, -1))?.some((e) => e.token[0] === '@' && e.words.length === 1)) out = w.slice(0, -1);
  }
  if (lex.fixed.size < 2000) lex.fixed.set(w, out);
  return out;
}

const BEFORE_NAME = new Set('its vote voting voted with w trust saw by near think thinks and ask why be is maybe was seen like not eject or'.split(' '));
const AFTER_NAME = new Set('is was sus vented killed did said isnt wasnt has faked lying scanned safe vents kills clear didnt'.split(' '));

/** Words, slang and typos to tokens, with one space between and around them. */
function tokens(raw: string, lex: Lexicon, topic = -1): string {
  const text = raw.normalize('NFKD').replace(/\p{M}+/gu, '').slice(0, MAX_CHAT_LENGTH + 20).replace(/['’‘`´]/g, '').replace(/\+\s?1\b/g, ' plusone ').replace(/^\s*\^+\s*/, ' plusone ').replace(/\b[wW]\//g, ' with ').replace(/[-=]+>|→/g, ' then ').replace(/[&+]/g, ' and ')
    .replace(/(\p{L})\s*\/\s*(\p{L})/gu, '$1 or $2').replace(/\s[-–—]+\s|[()\n:;*"“”]+|\.{2,}|…/g, ' , ');
  const words: string[] = (text.match(/[\p{L}\p{N}]+|[?!.,]+/gu) ?? []).slice(0, 70);
  const shouting = !/[a-z]/.test(raw);
  const low = words.map((w) => (/^[?!.,]/.test(w) ? (w.includes('?') ? '?' : w[0] === ',' ? ',' : '.') : fix(flat(w), lex)));
  const out: string[] = [];
  for (let i = 0; i < low.length; i++) {
    const w = low[i];
    const hit = lex.first.get(w)?.find((e) => {
      if (!e.words.every((x, j) => low[i + j] === x)) return false;
      const [prev, next] = [low[i - 1], low[i + e.words.length]];
      const stops = (x: string | undefined) => x === undefined || /^[?.,]$/.test(x);
      if (e.after) return /^(doing|do|did|cleaning|finishing|finished|putting|insert|inserting|on|monitoring|entering|fixing|swiping)$/.test((prev === 'the' || prev === 'my' ? low[i - 2] : prev) ?? '') || prev === 'my';
      if (e.exact) {
        // Somebody called "Skip" or "The": only where nothing but a name fits.
        if (PRONOUNS.has(w) && (words[i] !== e.exact || shouting || i === 0)) return w === 'the' && stops(prev) && /^(?:is|was|sus|vented|killed)$/.test(next ?? '');
        if (w === 'skip' && (prev === 'vote' || prev === 'not' || prev === 'and' || prev === 'or' || prev === 'is')) return false;
        return BEFORE_NAME.has(prev ?? '') ? stops(next) || AFTER_NAME.has(next) || next === 'in' : AFTER_NAME.has(next ?? '') && (stops(prev) || !PRONOUNS.has(w)) && prev !== 'i' && prev !== 'to';
      }
      if (e.token[0] === '@' && !e.name && COLOUR_THINGS.has(next)) return false;
      // "wait a sec", "the top of the list"
      if (w === 'sec' && /^(a|one|1|few|couple|per|last|30|10|5|15|20)$/.test(prev ?? '')) return false;
      return !(w === 'store' && prev === 'the') && !(w === 'com' && prev === '.');
    });
    if (hit) {
      out.push(hit.token);
      i += hit.words.length - 1;
    } else out.push(/^[?.,]$/.test(w) ? w : SHORT[w] ?? SPELT.get(w) ?? w);
  }
  // One of two Novas: "red nova", "nova (red)", or the one we were talking about. Otherwise it could be either, so it's nobody.
  for (let i = 0; i < out.length; i++) {
    const group = lex.same[Number(/^@same(\d+)$/.exec(out[i])?.[1] ?? -1)];
    if (!group) continue;
    let next = i + 1;
    while (/^(?:,|the|in|)$/.test(out[next] ?? '-')) next++;
    const beside = [i - 1, next].find((j) => group.some((p) => out[j] === `@${p}`));
    out[i] = beside !== undefined ? out[beside] : group.includes(topic) ? `@${topic}` : '@x';
    if (beside === next) {
      const end = out[next + 1] === 'one' ? next + 2 : next + 1;
      out.fill('', i + 1, out[i + 1] === ',' && out[end] === ',' ? end + 1 : end);
    } else if (beside !== undefined) out[beside] = '';
  }
  let s = ` ${out.filter(Boolean).join(' ')} `;
  // People on camera are where they are, not where the screen is.
  if (lex.cams) s = s.replace(new RegExp(`( (?:saw|kill|vent)(?: [^,.?]*)?) (?:on|from|through) (?:the )?${lex.cams} `, 'g'), '$1 ');
  for (const [re, to] of PHRASES) s = s.replace(re, to as string);
  return s;
}

// ---- statements ----

interface Part { link: string; t: string[]; q: boolean; /** Comes after a comma or a full stop. */ fresh: boolean; /** Comes after a full stop. */ stop?: boolean }

const VERBS = new Set('is am was were isnt wasnt dont doesnt didnt did do does cant can could couldnt will wont would have havent has never saw said think know went going left vent kill shift fake sus lying lie imp safe scan vote found report dead follow frame blame trust vouch BE CANTBE ATBODY SELFREPORT KILLEDBY SENSE in on at near with doing got keep keeps kept admit shifter THERE good legit fine thought lose win'.split(' '));
const SUBJECTS = new Set('i we he you nobody someone everyone body'.split(' '));
const LINKS = new Set('then but because so while when if unless until before after BEFORETHAT CORRECT'.split(' '));
const OPEN = new Set('i we saw think know said that if where who why how what when which trust vouch for about of from to with near and or not vote kill follow blame frame ask is am was were did do does can could would will isnt wasnt didnt dont doesnt cant couldnt wont wouldnt shouldnt ITS ITSNOT BE CANTBE NOWAY KILLEDBY shift found lets anyone everyone in on at only yes no tell let should never between either one my your his doubt stop ask thought except'.split(' '));
const STARTERS = new Set('vote skip lets trust ask stop check where who why what how anyone ITS ITSNOT BE CANTBE'.split(' '));
const IMPERATIVE = new Set('vote skip trust ask stop check'.split(' '));
const isWho = (t: string | undefined) => t !== undefined && t[0] === '@';
const isSubject = (t: string | undefined) => isWho(t) || SUBJECTS.has(t ?? '');

/** Cut a line into single statements, with or without punctuation to go by. */
function parts(s: string): Part[] {
  const t = s.trim().split(' ').filter((w) => w && w !== 'that' && !FILLER.has(w));
  const out: Part[] = [];
  let cur: Part = { link: '', t: [], q: false, fresh: true };
  const cut = (link: string, fresh = false, stop = false) => {
    // "Red was near": near what we were just talking about.
    if (cur.t[cur.t.length - 1] === 'near') cur.t[cur.t.length - 1] = 'THERE';
    if (cur.t.length) out.push(cur);
    const empty = !cur.t.length;
    cur = { link, t: [], q: false, fresh: fresh || (empty && cur.fresh), stop: stop || (empty && cur.stop) };
  };
  const full = () => cur.t.some((w) => VERBS.has(w) || STARTERS.has(w) || w[0] === '#' || w[0] === '%' || w === 'DUNNO' || w === 'NOPROOF');
  /** "red", "red and blue": where does whoever this is about end? */
  const group = (i: number) => {
    let j = i + 1;
    while ((t[j] === 'and' || t[j] === 'or' || t[j] === ',') && (isSubject(t[j + 1]) || t[j + 1] === 'me') && (t[j] !== ',' || t.slice(j + 2, j + 7).includes('and'))) j += 2;
    return j;
  };
  for (let i = 0; i < t.length; i++) {
    const w = t[i];
    const last = cur.t[cur.t.length - 1];
    if (w === ',' || w === '.' || w === '?') {
      // "red, blue and green": still one list.
      if (w === ',' && (isWho(last) || last === 'me') && isWho(t[i + 1]) && !(cur.t.length > 1 && VERBS.has(t[group(i + 1)] ?? '')) && /^(?:and|or|,)$/.test(t[i + 2] ?? '') && t.slice(i + 2, i + 6).some((x) => x === 'and' || x === 'or')) {
        cur.t.push(t.slice(i + 2, i + 6).includes('or') ? 'or' : 'and');
        continue;
      }
      if (w === '?') (cur.t.length ? cur : out[out.length - 1] ?? cur).q = true;
      cut('', true, w !== ',');
      continue;
    }
    if (w === 'TAKEBACK' || w === 'CONFESS') {
      cut('');
      cur.t.push(w);
      if (t[i + 1] === 'about' && isWho(t[i + 2])) cur.t.push(t[(i += 2)]);
      cut('');
      continue;
    }
    if (w === 'stop' && t[i + 1] === 'lying') cut('');
    if (LINKS.has(w)) {
      cut(w);
      continue;
    }
    if (w === 'and' || w === 'or') {
      const next = t[i + 1];
      const list = isSubject(last) || last === 'me';
      const to = isSubject(next) || next === 'me' ? group(i + 1) : i + 1;
      const governed = list && cur.t.length > 1 && OPEN.has(cur.t[cur.t.length - 2]) && !/^(?:and|or|if|think|know|said|that|ITS|between|either|one)$/.test(cur.t[cur.t.length - 2]);
      const verb = t[to];
      const starts = (isSubject(next) || next === 'me') && VERBS.has(verb ?? '') && !/^(?:in|on|at|near|with|THERE)$/.test(verb);
      if (STARTERS.has(next ?? '') || (starts && (!list || (governed && verb !== 'were'))) || (w === 'and' && !isSubject(next) && next !== 'me' && VERBS.has(next ?? '') && !/^(?:in|on|at|near|with)$/.test(next))) {
        if (full() || !list) {
          cut('and');
          continue;
        }
      }
      cur.t.push(w);
      continue;
    }
    if (cur.t.length && !OPEN.has(last) && full() && !(last === 'admit' && (w === 'ITS' || w === 'he' || isWho(w)))) {
      if ((STARTERS.has(w) && (last !== 'DUNNO' || w === 'skip' || w === 'vote' || (w === 'ITS' && t.slice(i, i + 5).includes('or'))) && !(w === 'skip' && /^(?:dont|ITSNOT|nobody|never)$/.test(cur.t[0])) && !(IMPERATIVE.has(w) && (last === 'you' || (isWho(last) && /^(?:why|did|who|is|was)$/.test(cur.t[0]))))) || (w === 'me' && (t[i + 1] === 'and' || t[i + 1] === 'in')) || (isSubject(w) && VERBS.has(t[group(i)] ?? ''))) cut('');
    }
    cur.t.push(w);
  }
  cut('');
  return out;
}

const YES = new Set('yes true same real THIS SENSE valid'.split(' '));
const NO = new Set('no false cap lie NOWAY NOTTRUE'.split(' '));
const GLUE = new Set('ITS it is i what said think so and , . that'.split(' '));
const ALONE_YES = new Set('fr frfr real this right definitely def 100 deadass ong totally literally obviously exactly ya word ikr deff clearly'.split(' '));
/** "Yes", "that's true" on its own, or "nah". */
function reaction(raw: string, s: string): 'agree' | 'disagree' | null {
  const words = split(raw).map(flat);
  if (words.length && words.every((w) => ALONE_YES.has(w))) return 'agree';
  const t = s.trim().split(' ').filter((w) => w && !FILLER.has(w) && w !== '?');
  if (!t.length) return null;
  const only = (set: Set<string>) => t.some((w) => set.has(w)) && t.every((w) => set.has(w) || GLUE.has(w));
  return only(YES) ? 'agree' : only(NO) ? 'disagree' : null;
}

/** Pick the meaning out of one chat message. */
export function understand(raw: string, speaker: string, l: SmartListener): Heard[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  // The game cuts messages off at 200. Nothing past that is read, whoever calls this.
  raw = raw.slice(0, MAX_CHAT_LENGTH);
  const lex = lexicon(l);
  const index = (id: string | null) => (id === null ? -1 : l.players.findIndex((p) => p.id === id));
  const me = index(speaker);
  let s = tokens(raw, lex, index(l.topic));
  if (me >= 0) s = s.replace(new RegExp(` @${me}(?= )`, 'g'), ' me');
  const quick = reaction(raw, s);
  if (quick) return [{ k: quick }];
  // "Blue wtf", "blue pls": calling out to them. "No blue" could go either way.
  if (/^ (?:no )?@\w+ (?:(?:wtf|wth|pls|plz|please|hey|hi|yo|sorry|no|thanks) )*$/.test(s) && !/^ @\w+ $/.test(s)) return [];
  if (/^ (?:hey|hi|yo|sorry|pls|please) @\w+ $/.test(s)) return [];
  return new Ear(l, me, index(l.victim), index(l.topic), index(l.previous)).hear(s);
}

class Ear {
  private out: Heard[] = [];
  /** Who this message has been about so far, or the talk before it. */
  private topic: number;
  private named = false;
  /** The first living player named. */
  private lead = -1;
  /** Who did the last thing: 'i', a player, or nobody yet. */
  private subject: number | 'i' | null = null;
  private you: number;
  private room: string | null = null;
  /** Whose story we're being told ("red said nav but..."). */
  private told = -1;
  private sawIt: 'kill' | 'vent' | 'shift' | null = null;

  constructor(private readonly l: SmartListener, private readonly me: number, private readonly victim: number, topic: number, previous: number) {
    this.topic = topic === me ? -1 : topic;
    this.you = previous === me ? -1 : previous;
  }

  hear(line: string): Heard[] {
    let s = line;
    // "Yeah, it's red": backs up the last speaker as well as saying something.
    let lead: 'agree' | 'disagree' | null = null;
    const yes = /^ (?:(?:oh|ok|okay|so|well|lol|can|i|@\w+|he) )*(?:yes|true|same)(?: [,.])? (?!story)/.exec(s);
    const no = /^ (?:(?:oh|ok|okay|so|well|lol|what \?|@\w+) )*(?:no|false|cap|NOWAY|NOTTRUE|lie|ITS lie)(?: [,.] | (?=@|ITS|i |he |we |you |me |#))/.exec(s);
    if (yes || no) {
      lead = yes ? 'agree' : 'disagree';
      s = ` ${s.slice((yes ?? no)![0].length)} `.replace(/ {2,}/g, ' ');
    } else s = s.replace(/^ (?:i )?can confirm(?: [,.])? /, () => ((lead = 'agree'), ' '));
    const all = parts(s);
    const nameOnly = (p: Part | undefined) => p !== undefined && p.t.length === 1 && isWho(p.t[0]);
    let skipNext = false;
    all.forEach((p, i) => {
      const next = all[i + 1];
      if (skipNext && !p.fresh && !['but', 'because'].includes(p.link) && !p.t.includes('skip')) {
        skipNext = false;
        return;
      }
      const follows = skipNext;
      skipNext = false;
      if (p.link === 'if' || p.link === 'unless') {
        // "If it's not red it's blue": one of the two.
        const [a, b] = [this.people(p.t), next ? this.people(next.t) : []];
        const not = p.t.some((w) => /^(?:ITSNOT|isnt|wasnt|not|didnt)$/.test(w));
        if (p.link === 'if' && not && a.length === 1 && b.length === 1 && a[0] !== b[0]) this.either([a[0], b[0]]);
        // What follows only holds if the "if" does.
        skipNext = p.link === 'if' && (p.fresh || i === 0 || !!next && !next.fresh && /^(?:vote|ITS|skip|lets)$/.test(next.t[0]));
        if (next?.stop) skipNext = false;
        else if (skipNext && next) next.fresh = false;
        return;
      }
      if (follows && p.link === '' && !p.t.includes('skip')) return;
      // "Nova killed him, no wait, it was Echo": what was said about Nova goes for Echo instead.
      if (p.link === 'CORRECT' && this.correct(p, all[i - 1])) return;
      // "Red, where were you": talking to them, not about them.
      if (nameOnly(p) && (next || i > 0) && !p.q) {
        const w = this.people(p.t)[0];
        if (w !== undefined) {
          this.you = w;
          this.about(w);
        }
        // "Not red, blue"
        const other = !next && all[i - 1]?.t.length === 2 && /^(?:not|ITSNOT) @\d+$/.test(all[i - 1].t.join(' '));
        if (other || all.every(nameOnly)) this.accuse(w, null);
        return;
      }
      this.only = all.length === 1;
      this.ending = !next;
      this.first ??= p;
      this.prev = all[i - 1];
      this.part(p, next);
    });
    const out = this.out;
    // Only the last place someone names is where they ended up.
    const selves = out.filter((h) => h.k === 'self' && h.room);
    selves.slice(0, -1).forEach((h) => h.k === 'self' && (h.before = true));
    for (const h of selves) if (h.k === 'self' && this.early.has(h)) {
      h.before = true;
      const last = selves[selves.length - 1];
      if (last !== h && last.k === 'self' && !this.early.has(last)) delete last.before;
    }
    const later = selves.filter((h) => h.k === 'self' && !this.early.has(h));
    if (later.length) delete (later[later.length - 1] as { before?: boolean }).before;
    const says = out.some((h) => !['self', 'askWhere', 'askWhy', 'askBody', 'askWho', 'askSaw', 'askTask', 'role'].includes(h.k));
    if (lead && !out.some((h) => h.k === 'confess') && (says || !out.length) && !(lead === 'disagree' && !out.length && all.length)) out.unshift({ k: lead });
    return out;
  }

  // ---- saying it ----

  private readonly early = new Set<Heard>();
  private id(i: number): string {
    return this.l.players[i].id;
  }
  private alive(i: number | undefined): i is number {
    return i !== undefined && i >= 0 && i !== this.me && !this.l.players[i].dead;
  }
  private about(i: number): void {
    if (i < 0 || i === this.me) return;
    if (this.lead < 0 && this.alive(i)) this.lead = i;
    this.topic = i;
    this.named = true;
  }
  private accuse(i: number | undefined, witness: 'kill' | 'vent' | 'shift' | 'fake' | null, room?: string): void {
    if (!this.alive(i)) return;
    const who = this.id(i);
    const old = this.out.find((h) => h.k === 'accuse' && h.who === who && (!witness || !h.witness || h.witness === witness));
    if (old && old.k === 'accuse') {
      old.witness ??= witness;
      if (room && witness) old.room ??= room;
    } else {
      // Changed their mind mid-line: the last word counts.
      this.out = this.out.filter((h) => !(h.k === 'clear' && h.who === who));
      this.out.push({ k: 'accuse', who, witness, ...(room && witness ? { room } : {}) });
    }
    this.about(i);
  }
  private clear(i: number | undefined, scan = false): void {
    if (!this.alive(i)) return;
    const who = this.id(i);
    if (this.out.some((h) => h.k === 'accuse' && h.who === who && h.witness)) return;
    this.out = this.out.filter((h) => !(h.k === 'accuse' && h.who === who));
    const old = this.out.find((h) => h.k === 'clear' && h.who === who);
    if (old && old.k === 'clear') {
      if (scan) old.scan = true;
    } else this.out.push({ k: 'clear', who, ...(scan ? { scan } : {}) });
    this.about(i);
  }
  private either(is: number[]): void {
    const who = [...new Set(is)].filter((i) => this.alive(i));
    if (who.length === 1) this.accuse(who[0], null);
    else if (who.length && !this.out.some((h) => h.k === 'either')) this.out.push({ k: 'either', of: who.map((i) => this.id(i)) });
  }
  private add(h: Heard): void {
    if (h.k === 'askWhy') {
      const asked = this.out.find((o) => o.k === 'askWhy');
      if (asked && (h.who === null || (asked as { who: string | null }).who === null)) return void ((asked as { who: string | null }).who ??= h.who);
    }
    const { room: _, ...bare } = h as Heard & { room?: string };
    const same = this.out.find((o) => {
      const { room: r, ...rest } = o as Heard & { room?: string };
      return JSON.stringify(rest) === JSON.stringify(bare) && (r === undefined || !('room' in h) || h.room === undefined || r === h.room);
    }) as (Heard & { room?: string }) | undefined;
    if (!same) this.out.push(h);
    else if ('room' in h && h.room !== undefined) same.room ??= h.room;
  }
  private self(room: string | null, task: string | null, early = false): void {
    if (!room && !task) return;
    const last = this.out.filter((h) => h.k === 'self').pop();
    this.subject = 'i';
    if (last && last.k === 'self' && !early && !this.early.has(last)) {
      if ((!room || !last.room || last.room === room) && (!task || !last.task || last.task === task)) {
        if (room) last.room = room;
        if (task) last.task = task;
        return;
      }
      if (last.room === room && !task) return;
    }
    const h: Heard = { k: 'self', ...(room ? { room } : {}), ...(task ? { task } : {}) };
    if (early) this.early.add(h);
    this.out.push(h);
  }

  // ---- reading one statement ----

  /** Players in it, in order. The speaker is never one of them. */
  private people(t: readonly string[] | string): number[] {
    const text = typeof t === 'string' ? t : t.map((w, i) => (w === 'he' ? this.he(t, i) : w)).join(' ');
    return [...new Set([...text.matchAll(/@(\d+)/g)].map((m) => Number(m[1])))].filter((i) => i !== this.me);
  }
  /** Who "him" or "they" is. */
  private he(t: readonly string[], i: number): string {
    let near = -1;
    for (let j = 0; j < i; j++) if (/^@\d+$/.test(t[j])) near = Number(t[j].slice(1));
    const object = /^(?:kill|with|near|follow|saw|frame|trust|vouch|for|of|about|vote|ask|to|blame|KILLEDBY|on|found)$/.test(t[i - 1] ?? '');
    if (near >= 0 && !object) return `@${near}`;
    if (this.topic >= 0 && this.topic !== near) return `@${this.topic}`;
    if (near >= 0 && near !== this.victim && this.victim >= 0 && /^(?:near|with|kill)$/.test(t[i - 1] ?? '')) return `@${this.victim}`;
    if (near < 0 && this.victim >= 0 && (t[i - 1] === 'kill' || t.some((w) => w === 'found' || w === 'dead' || w === 'body'))) return `@${this.victim}`;
    return '@x';
  }

  /** Puts the last thing said right, if that's all this does. */
  private correct(p: Part, was?: Part): boolean {
    const who = this.people(p.t);
    const last = [...this.out].reverse().find((h) => 'who' in h || h.k === 'body' || h.k === 'self') as (Heard & { who?: string | null; room?: string }) | undefined;
    if (!last) return false;
    const room = this.rooms(` ${p.t.join(' ')} `)[0]?.id;
    if (room && !who.length && p.t.length < 4 && last.room) {
      last.room = this.room = room;
      return true;
    }
    if (who.length !== 1 || !last.who || !p.t.every((w) => isWho(w) || /^(?:he|ITS|BE|i|said|think|me)$/.test(w) || (w === 'vote' && last.k === 'vote'))) return false;
    if (/^(?:accuse|vote|clear)$/.test(last.k) && !this.alive(who[0])) return false;
    // "Not red, i meant blue"
    if (last.k === 'clear' && was?.t.some((w) => /^(?:ITSNOT|not|isnt|wasnt)$/.test(w))) this.accuse(who[0], null);
    else last.who = this.id(who[0]);
    this.about(who[0]);
    this.subject = who[0];
    return true;
  }
  /** Gives themselves up: "im the impostor", "i killed him", "it was me", "vote me". */
  private confesses(p: Part, x: string, next: Part | undefined): boolean {
    if (p.q || next?.link === 'if' || p.link === 'if' || next?.t.some((w) => /^(?:lose|win|saw|regret|false)$/.test(w)) || / (?:not|didnt|dont|never|wasnt|isnt|would|could|if|thought|think|apparently|suddenly|why|who|said|cant|almost|nearly) /.test(x)) return false;
    const start = '^(?: (?:and|but|so|yes|fine|alright|then|well|honestly|because))*';
    const rest = '(?: (?:out|off|then|now|first|please|already|whatever|idc|so|what|ok|happy|dont|care|i|fast|lol|gg))* $';
    return / CONFESS /.test(x) || new RegExp(`${start} (?:i am|me) imp `).test(x) || new RegExp(`${start} i (?:did )?kill (?:(?:@\\w+|he|someone|everyone|you|them|in|and|#\\w+) |$)`).test(x) || new RegExp(`${start} i (?:(?:did|done) it|admit(?: it)?)${rest}`).test(x)
      || (new RegExp(`${start} ITS me $`).test(x) && next?.t[0] !== 'who') || new RegExp(`${start}(?: (?:just|go|ahead|lets|you (?:can|should|guys can)))* vote me${rest}`).test(x);
  }

  private part(p: Part, next?: Part): void {
    if (p.t[0] === 'TAKEBACK') {
      // Whatever they'd just said, they didn't mean it.
      this.out = this.out.filter((h) => !/^(?:accuse|vote|confess|either)$/.test(h.k));
      this.add({ k: 'takeBack' });
      return this.people(p.t).forEach((i) => this.clear(i));
    }
    let t = p.t.map((w, i) => (w === 'he' ? this.he(p.t, i) : w));
    // Talking to someone: "red where were you", "where were you red", or whoever spoke last.
    if (t.includes('you') || t.includes('your')) {
      const at = t.indexOf('you');
      // "Red did you vent" is asking Red, with or without a question mark.
      const asked = t[2] === 'you' && /^(?:did|didnt|do|does|dont|is|are|am|was|were|have|has|can|could|will|would|BE)$/.test(t[1] ?? '');
      if (isWho(t[0]) && (asked || !VERBS.has(t[1])) && t[1] !== 'and' && t[1] !== 'or') {
        this.you = Number(t[0].slice(1));
        t = t.slice(1);
      } else if (t.length > 2 && isWho(t[t.length - 1]) && !OPEN.has(t[t.length - 2])) {
        this.you = Number(t[t.length - 1].slice(1));
        t = t.slice(0, -1);
      } else if (at < 0 && isWho(t[0])) this.you = Number(t[0].slice(1));
      if (Number.isNaN(this.you)) this.you = -2; // somebody who isn't playing
      if (this.you !== -1) t = t.map((w) => (w === 'you' ? (this.you < 0 ? '@x' : `@${this.you}`) : w));
    }
    const toYou = p.t.includes('you') || p.t.includes('your');
    // "Red did he vent": the same as "did red vent".
    let x = ` ${t.join(' ')} `.replace(/^ (@\w+) (did|is|was|has|have) \1 /, ' $2 $1 ');
    const has = (re: RegExp) => re.test(x);
    const who = this.people(x);
    if (has(/ thought /) && who.length === 1) this.about(who[0]);
    if (has(/ thought | would i | would we |^ i (?:wish|hope|want|need) | except /)) return;
    if (this.confesses(p, x, next)) return this.add({ k: 'confess' });
    if (has(/ DUNNO/)) {
      x = x.slice(0, x.indexOf(' DUNNO') + 1);
      if (/^(?: @\w+| but| so| and)* $/.test(x)) return void (who[0] !== undefined && this.about(who[0]));
    }
    if (has(/ (?:i|me)(?: (?:am|was|is|can))?(?: \w+)? engineer|^ engineer (?:$|THERE|i |me |main)| i (?:can |did |was )?(?:vent|went vent)(?: |$)/) && !has(/ (?:not|didnt|dont|cant|never|havent) (?:vent|engineer)|@/)) return void this.add({ k: 'role', role: 'engineer' });
    if (has(/ (?:i|me)(?: (?:am|was|is))?(?: \w+)? scientist|^ scientist (?:$|THERE|i )/) && !has(/ not |@/)) return void this.add({ k: 'role', role: 'scientist' });

    const engineer = /@(\d+) (?:is |was )?(?:\w+ )?engineer /.exec(x);
    if (engineer && !p.q && !has(/ (?:not|isnt|said|if|can) |^ (?:is|was|are) /)) {
      // Then the vent was theirs to use.
      const i = Number(engineer[1]);
      this.engineers.add(i);
      this.out = this.out.filter((h) => !(h.k === 'accuse' && h.witness === 'vent' && h.who === this.id(i)));
      return this.about(i);
    }
    if (this.question(p, x, who, toYou)) return;

    // What somebody else says they saw is their word, not the speaker's.
    const quote = /^(?: and| or)? (?:@|some|every)(\w+)(?: (?:just|even|literally|also))? (?:said|think|saw|know)(?= )/.exec(x);
    if (quote) {
      const by = /^\d+$/.test(quote[1]) ? Number(quote[1]) : -1; // somebody, or a colour nobody wears
      const rest = ` ${x.slice(quote[0].length).trim()} `;
      const others = this.people(rest).filter((i) => i !== by);
      const living = others.filter((i) => this.alive(i));
      const sawMe = /^ (?:me|i|us) /.test(rest) && / saw$/.test(quote[0]);
      if (sawMe) {
        const room = this.rooms(rest)[0]?.id;
        this.with(by, room);
        if (room) this.self(room, null);
        return;
      }
      // "Red said it was him": that's giving himself up.
      if (by >= 0 && / said$/.test(quote[0]) && new RegExp(` (?:ITS|BE) @${by} | @${by} (?:is )?(?:imp|kill|did it) `).test(rest) && !/ (?:not|didnt|never|isnt|wasnt) /.test(rest)) return this.accuse(by, null);
      if (living.length && / (?:vent|kill|shift|shifter|fake|did it) /.test(rest) && !/ (?:didnt|not|never|wasnt) /.test(rest)) this.accuse(living[0], null);
      else if (by >= 0 && / said$/.test(quote[0])) {
        this.told = by;
        this.toldRooms = this.rooms(rest).map((r) => r.id);
      }
      // "Red said he was in nav": he is red. "Pink thinks so too" isn't about pink.
      if (others.length) this.about(others[0]);
      else if (by >= 0 && this.told === by) this.topic = by;
      else if (/ know$/.test(quote[0])) this.about(by);
      this.subject = others[0] ?? (by >= 0 && this.told === by ? by : null);
      return;
    }
    // "I think", "I swear": whatever comes after it.
    let hedged = false;
    let not = false;
    const think = /^(?: i| we| me)?(?: (?:am|did|do|can|will|would|was))*( dont| didnt| doesnt| not)? (think|know|said)(?: you| everyone| him)?(?= )/.exec(x) ?? /^( )?(think)(?= )/.exec(x);
    if (think) {
      hedged = think[2] === 'think';
      not = !!think[1]?.trim();
      if (not && think[2] !== 'think') return;
      x = ` ${x.slice(think[0].length).trim()} `;
      if (!x.trim()) return;
      // "My guess is red", "I think red": as good as pointing.
      if (/^ (?:@\d+ )(?:(?:and|or) @\d+ )*$/.test(x)) x = ` ITS${x}`;
    }
    if (not) x = ` ITSNOT${x}`;
    this.statement(p, x, hedged, toYou);
  }

  private rooms(x: string): { id: string; at: number }[] {
    const y = x.replace(/ THERE(?= )/g, () => (this.room ? ` #${this.l.rooms.findIndex((r) => r.id === this.room)}` : ''));
    return [...y.matchAll(/#(\d+)/g)].map((m) => ({ id: this.l.rooms[Number(m[1])].id, at: m.index }));
  }
  private with(i: number | undefined, room?: string): void {
    if (i === undefined || i < 0 || i === this.me) return;
    this.add({ k: 'with', who: this.id(i), ...(room ? { room } : {}) });
    this.about(i);
  }

  /** Something being asked? True if that's all there is to it. */
  private question(p: Part, x: string, who: number[], toYou: boolean): boolean {
    const has = (re: RegExp) => re.test(x);
    const first = who[0];
    const id = (i: number | undefined) => (i === undefined || i < 0 ? null : this.id(i));
    const ask = (h: Heard) => {
      this.add(h);
      if (first !== undefined) {
        this.about(first);
        this.you = first;
      }
      return true;
    };
    if (p.link === 'when' && !has(/ (?:where|why) /)) return has(/^ (?:did|was|is|were) /);
    const nobodyWeKnow = has(/ @x /) && !who.length;
    const start = /^(?: @\w+)?(?: (?:and|or|so|but|please|then|well))*(?: (?:everyone|we|all)(?: (?:need|to|said|know))*| (?:can|could) (?:you|@\w+)(?: said| tell)(?: us| me)?| (?:tell|said)(?: us| me)?)? (where|who|why|what|which|how|anyone|location|alibi|your alibi|any|did|does|do|has|have|is|was|were|can|thoughts|suspects|suspect|ideas)(?= )/.exec(x)?.[1] ?? '';
    const target = first ?? (toYou && this.you >= 0 ? this.you : undefined);

    if ((start === 'where' || (p.q && has(/ where /)) || has(/^(?: @\w+| in)? (?:what|which) room /) || (has(/ location /) && (p.q || x.trim().split(' ').length < 5))) && !has(/ (?:never|didnt|dont|i know) .*where /)) {
      if (nobodyWeKnow && !has(/ everyone /)) return true;
      if (has(/ saw @/)) return ask({ k: 'askSaw', who: id(first) });
      if (has(/ (?:vent|kill|fake) /) && target !== undefined) return ask({ k: 'askWhy', who: id(target) });
      if (has(/ everyone | everybody | all | we | us | people /) && first === undefined) return ask({ k: 'askWhere', who: null });
      if (has(/ body | found | it | ITS | report | dead | kill /) || (first !== undefined && first === this.victim)) return ask({ k: 'askBody' });
      if (target !== undefined) return ask({ k: 'askWhere', who: id(target) });
      return ask(this.victim >= 0 && !toYou ? { k: 'askBody' } : { k: 'askWhere', who: null });
    }
    if (has(/ alibi /) && (p.q || toYou || /^wh/.test(start) || has(/^(?: @\w+)? alibi(?: @\w+)? $/)) && !has(/ no alibi | as | me /)) return nobodyWeKnow || ask({ k: 'askWhere', who: id(target) });

    if (start === 'why' || has(/ why $/) || (p.q && has(/ why /))) {
      if (has(/ would | skip | quiet | silent | afk | slow /) || nobodyWeKnow) return true;
      const verb = / (vent|kill|shift|fake|lying|lie|follow|ATBODY|frame|report|SELFREPORT) /.exec(x);
      // "Why did you vent?" takes it as given that they did.
      if (verb && target !== undefined && !has(/ THERE /)) {
        if (verb[1] === 'report' && !has(/ (?:didnt|not|never|dont) /)) return ask({ k: 'askWhy', who: id(target) });
        const w = verb[1];
        this.you = target;
        this.accuse(target, w === 'vent' || w === 'kill' || w === 'shift' || w === 'fake' ? w : null, this.rooms(x)[0]?.id);
        return true;
      }
      if (has(/ me | am i | i am | i sus /) && !(first !== undefined && has(/ why @/) && !has(/ (?:vote|blame|sus) /))) return ask({ k: 'askWhy', who: this.me >= 0 ? this.id(this.me) : null });
      if (first !== undefined) return ask({ k: 'askWhy', who: id(first) });
      if (/^(?: (?:why|is|it|ITS|not|he|so|and|you|know|what|did|do|vote|DUNNO|on|about|him))+ $/.test(x)) return ask({ k: 'askWhy', who: toYou && has(/ why (?:is )?@/) ? id(this.you) : null });
      return start === 'why';
    }

    const any = start === 'anyone' || start === 'any' || has(/^(?: (?:did|does|do|has|have|can|could|was|were|is|so|and))* (?:anyone|any) /) || has(/ (?:anyone|anything|someone) /) && (p.q || /^(?:did|do|have|has|was|were|is|can)$/.test(start));
    if (start === 'who' || any) {
      if (nobodyWeKnow || has(/ skip /)) return true;
      const room = this.rooms(x)[0]?.id;
      // "Who were you with?" gets the same answer as "where were you?"
      if (toYou && has(/ with /) && (first === undefined || first === this.you) && !has(/ saw /)) return ask({ k: 'askWhere', who: id(target) });
      if (start === 'who' && has(/ vote (?:@|me )| said | engineer | scientist | call | button | dead | playing | won | left |^(?: \w+)* who (?:\w+ )?(?:found|report)/)) return true;
      if (first !== undefined && has(/ (?:saw|with|near|vouch|for|was|confirm|clear|safe|scan|know|alone) /)) return ask({ k: 'askSaw', who: id(first), ...(room ? { room } : {}) });
      if (has(/ (?:sus|imp|vote|kill|vent|did it|is it|ITS|idea|ideas|think|lying|next|suspects?|leads?|theories|guesses|shift|shifter|info|clues?|could|fake) /) || has(/^(?: (?:who|is|it|so|and|we|the|then|now|you|did|was|do|but|ITS))+ $/)) return ask({ k: 'askWho' });
      if (room) return ask({ k: 'askSaw', who: null, room });
      if (has(/ saw | anything | something | SAWIT /)) return ask({ k: 'askSaw', who: null });
      if (first !== undefined) return ask({ k: 'askWhy', who: id(first) });
      return true;
    }
    if (/^ (?:thoughts|suspects?|ideas|theories|opinions) $/.test(x) || (p.q && /^ (?:sus|vote|imp) $/.test(x))) return ask({ k: 'askWho' });

    if (start === 'what' || start === 'which' || (p.q && has(/ (?:what|task) /))) {
      if (nobodyWeKnow) return true;
      if (has(/ saw /)) return ask({ k: 'askSaw', who: id(first !== this.you ? first : undefined) });
      if (has(/ we /)) return true;
      if (has(/ task | doing | do | did $|did @\d+ $/)) return ask({ k: 'askTask', who: id(target) });
      if (start === 'what' || start === 'which') return true;
    }

    const asked = p.q || /^(?: (?:so|and|but))? (?:did|does|do|is|was|were|has|have|can) (?:@|i |he |you |ITS|it |we )/.test(x) || /^ @\w+ (?:did|do|is|was|were|have|can) you /.test(x);
    if (!asked || has(/^ (?:i|me|we) | vote | skip /)) return false;
    if (p.q && has(/ body /) && !this.rooms(x).length) return ask({ k: 'askBody' });
    if (nobodyWeKnow || has(/ (?:engineer|scientist|dead|alive|afk|ok|okay|ready|left|connected|back|there) $/) || (first !== undefined && first === this.victim && !has(/#| with /))) return true;
    if (first === undefined) return !has(/ (?:body|#\d+|%\d+|ITS) /) && (p.q || x.trim().split(' ').length > 1) && !has(/ NOPROOF /);
    if (toYou && first === this.you && who.length === 1) {
      if (has(/ (?:doing|task|%\d+) /)) return ask({ k: 'askTask', who: id(first) });
      if (has(/#| THERE /)) return ask({ k: 'askWhere', who: id(first) });
      if (has(/ (?:saw|with) /)) return ask({ k: 'askSaw', who: null });
      return ask({ k: 'askWhy', who: id(first) });
    }
    if (has(/ or /) && who.length > 1) return ask({ k: 'askWho' });
    if (has(/#| with | near | saw | THERE | alone /)) return ask({ k: 'askSaw', who: id(who.find((i) => i !== this.you) ?? first) });
    return ask({ k: 'askWhy', who: id(first) });
  }

  private statement(p: Part, x0: string, hedged: boolean, toYou: boolean): void {
    let x = x0;
    const has = (re: RegExp) => re.test(x);
    const NEG = new RegExp(` (?:ITSNOT|CANTBE|${NOT}|nobody) `);
    // "I saw red but not blue", "with red not blue": says nothing about blue.
    const tail = / (?:and )?not (?:@\d+ (?:(?:and|or) )?)+$/.exec(x);
    const rest = tail?.index === 0 && p.link === 'but' ? ` ${this.prev?.t.join(' ') ?? ''} ` : x.slice(0, (tail?.index ?? 0) + 1);
    if (tail && / (?:saw|with|near|vote|trust|vouch|safe) |#\d/.test(rest)) {
      // Trusting red but not blue does say something.
      if (/ trust /.test(rest) && !NEG.test(rest)) this.people(tail[0]).forEach((i) => this.accuse(i, null));
      x = `${x.slice(0, tail.index)} `;
      if (!x.trim()) return;
    }
    // "Red was in cafe, blue wasn't"
    const absent = /^(?: (?:but|and))* @(\d+) (?:wasnt|isnt) $/.exec(x);
    const before = this.out[this.out.length - 1];
    if (absent && this.room && this.told !== Number(absent[1]) && before && /^(?:saw|self|with|together|body)$/.test(before.k)) return this.add({ k: 'notIn', who: this.id(Number(absent[1])), room: this.room });
    let who = this.people(x);
    const someone = has(/@/);
    const mine = has(/ (?:i|me|we|us|my) /);
    const rooms = this.rooms(x);
    const room = rooms.length ? rooms[rooms.length - 1].id : undefined;
    const iSaw = has(/ saw /) && !has(/@\d+ saw /);

    // ---- seen doing it ----
    const deed = / (vent|kill|KILLEDBY|shift|shifter|fake)(?= )/.exec(x);
    if (deed) {
      const before = x.slice(0, deed.index + 1);
      const after = x.slice(deed.index + deed[0].length);
      const what = deed[1] === 'KILLEDBY' ? 'kill' : deed[1] === 'shifter' ? 'shift' : (deed[1] as 'kill' | 'vent' | 'shift' | 'fake');
      let did = deed[1] === 'KILLEDBY' ? this.people(after).slice(0, 1) : this.people(before);
      const passive = deed[1] === 'kill' && / (?:was|got|is|were|get|been) $/.test(before);
      if (did.length > 1 && !/@\d+ (?:and @\d+ )+$/.test(before)) did = did.slice(-1);
      // "It's Rex! killed Nova": still Rex.
      if (!did.length && !passive && !/@x|(?:^| )(?:i|me|we|you|someone|nobody|he|the|no) /.test(before) && typeof this.subject === 'number' && this.named) did = [this.subject];
      if (passive) {
        if (room && !has(NEG)) this.add({ k: 'body', room });
        return;
      }
      if (has(/ (?:i|we) (?:didnt|dont|never|havent)(?: \w+)? saw /) || / (?:i|we|me) (?:\w+ ){0,2}$/.test(before) && !iSaw) return;
      // "Red says he saw me vent"
      if (/ me (?:do |did |go )?$/.test(before)) did = [];
      if (/ (?:can|could|would|will|if|might) (?:\w+ )?$| (?:chance|able|enough|time|how|want|wants|going|here|easy) to $/.test(before)) return;
      if (what === 'kill' && /^ me /.test(after)) return;
      if (NEG.test(before)) return did.forEach((i) => this.clear(i));
      if (what === 'vent') did = did.filter((i) => !this.engineers.has(i));
      if (did.length) {
        const sure = what === 'fake' ? 'fake' as const : hedged && !iSaw ? null : what;
        // "Red is the shapeshifter" is a guess, unless they say they saw it.
        for (const i of did.slice(0, 3)) this.accuse(i, / (?:tried|almost|nearly|wanted|try|trying) (?:\w+ )?$/.test(before) || deed[1] === 'shifter' && !iSaw && !has(/ SAWIT /) || / admit /.test(before) ? null : sure, room);
        this.subject = did[0];
        if (rooms[0]) this.room = rooms[0].id;
        return;
      }
      if (iSaw && what !== 'fake') this.sawIt = what;
      if ((someone || what === 'fake') && !has(/ lying /)) return;
    }
    if (has(/ BARUP /)) return this.clear(who[0] ?? this.named_());

    if (p.link === 'because' && has(/^ of @\d+ (?:$|and)/)) return this.accuse(who[0], null);
    // "Walked into elec and found him"
    if (has(/ found /) && !rooms.length && this.room && !p.fresh && !has(NEG) && (has(/ body /) || who[0] === this.victim)) return this.add({ k: 'body', room: this.room });

    // ---- one of two ----
    const or = has(/@\d+ (?:and @\d+ )*or @/) || /@\d+ (?:and|or) @/.test(x.slice(Math.max(0, x.search(/ (?:either|between|one of) /)))) && has(/ (?:either|between|one of) /);
    if (has(/ one of /) && who.length > 1 && !has(NEG)) return this.either(who);
    if (or && !has(NEG) && !has(/ (?:with|saw|safe) /)) return this.either(who);
    if (has(/ (?:one of|between|either|both of) /) && who.length < 2 && !rooms.length) return;

    // ---- votes ----
    const vote = / vote(?= )/.exec(x);
    if (vote) {
      const [before, after] = [x.slice(0, vote.index + 1), x.slice(vote.index)];
      if (/ (?:dont|not|never|cant|stop|wouldnt|shouldnt|no|didnt|isnt|wont|ITSNOT) (?:\w+ ){0,2}$/.test(before)) return this.people(after).forEach((i) => this.clear(i));
      if (/ skip /.test(after)) return this.add({ k: 'skip' });
      if (/@/.test(before) && !toYou && !(/^ @\d+ $/.test(before) && x === ` ${before.trim()} vote ${before.trim()} `)) return;
      for (const i of this.people(after).slice(0, 2)) if (this.alive(i)) {
        this.add({ k: 'vote', who: this.id(i) });
        this.about(i);
      }
      if (who.length || someone) return;
    }
    const going = /^(?: (?:i|we|is|am|all|lets|so|was|just))* (?:going|on|out|lets went|everyone on)(?: (?:with|for|on))? @(\d+) $/.exec(x) ?? /^(?: (?:lets|get|and))* @(\d+) (?:out|bye|gone|going out) $/.exec(x);
    if (going && this.alive(Number(going[1]))) {
      this.about(Number(going[1]));
      return this.add({ k: 'vote', who: this.id(Number(going[1])) });
    }
    if (has(/ skip /) && !who.length) {
      if (!has(/ (?:dont|cant|no|not|never|why|stop|shouldnt|didnt|wont|who|after|ITSNOT|nobody|\d+) (?:\w+ ){0,3}skip | skip (?:is|lose|we lose|ITS|and we lose) /)) this.add({ k: 'skip' });
      return;
    }

    // ---- with me ----
    if (has(/ with (?:me|us) /) || has(/ (?:i|we|me) .*with (?:@|someone)/) || /^(?: (?:was|just|and|alone|in|at|on|near|to|from|went|left|my|scan|#\d+|\w+ing|%\d+))* with @/.test(x) && (this.subject === 'i' || this.subject === null && !this.named) || has(/^(?: (?:just|was|ITS|only))* with @/)) {
      const other = has(/ with (?:me|us) /) ? who : this.people(x.slice(x.indexOf(' with ')));
      if (!iSaw) {
        if (has(NEG)) {
          const i = other[0] ?? (someone ? undefined : this.named_());
          if (i !== undefined && !has(/ nobody /)) {
            this.add({ k: 'notWith', who: this.id(i) });
            if (this.told === i) this.accuse(i, null);
            this.about(i);
          }
          return;
        }
        const list = other.length || someone ? other : [this.named_()];
        const early = p.link === 'BEFORETHAT' || p.link === 'after';
        for (const i of list) if (i !== undefined) this.with(i, room);
        rooms.slice(0, -1).forEach((r) => this.self(r.id, null, early));
        if (room || this.task(x)) this.self(room ?? null, this.task(x), early);
        this.room = room ?? this.room;
        if (typeof list[0] === 'number') this.topic = list[0];
        this.subject = 'i';
        return;
      }
    }
    const beside = /^(?: (?:just|so|and|then|ITS|was|only))* (?:(?:me|i) (?:and|with) ((?:@\d+ (?:and )?)+)|((?:@\d+ (?:and )?)+)(?:and )?(?:me|i|us) )/.exec(x);
    if (beside && !has(NEG)) {
      for (const i of this.people(beside[1] ?? beside[2])) this.with(i, room);
      if (room || this.task(x)) this.self(room ?? null, this.task(x));
      this.room = room ?? this.room;
      return;
    }
    if (has(/ follow /)) {
      const at = x.indexOf(' follow ');
      const [chaser, chased] = [this.people(x.slice(0, at + 1)), this.people(x.slice(at))];
      if (has(NEG)) return;
      if (/ (?:i|we|me) /.test(x.slice(0, at + 1)) && !iSaw) return chased.forEach((i) => this.with(i, room));
      const by = chaser[chaser.length - 1] ?? (someone ? undefined : this.named_());
      if (by !== undefined) {
        this.accuse(by, null);
        if (chased[0] !== undefined && chased[0] !== by) this.add({ k: 'together', a: this.id(by), b: this.id(chased[0]), ...(room ? { room } : {}) });
      }
      return;
    }
    if (has(/^(?: (?:just|you|can|go|so|and|even))* ask @/)) return this.with(who[0]);
    if (has(/ vouch /)) {
      if (has(NEG)) return;
      if (/@\d+ (?:\w+ )?vouch /.test(x)) return this.with(who[0]);
      return who.forEach((i) => this.clear(i));
    }

    // ---- good and bad ----
    const lists = (re: RegExp): number[] => {
      const m = re.exec(x);
      if (!m) return [];
      const before = this.people(x.slice(0, m.index + 1));
      return before.length ? before : this.people(x.slice(m.index));
    };
    const place = () => {
      // "Red was acting weird in admin" also says where red was.
      if (rooms.length && who.length === 1 && !has(NEG)) this.places(p, x, who, rooms, iSaw);
    };
    if (has(/ trust /)) {
      const bad = NEG.test(x.slice(0, x.indexOf(' trust ') + 1));
      return this.people(x.slice(x.indexOf(' trust '))).forEach((i) => (bad ? this.accuse(i, null) : this.clear(i)));
    }
    if (has(/ doubt /) && who.length) return who.forEach((i) => this.clear(i));
    if (has(/ visuals? /) && who.length && !has(NEG)) return this.clear(who[0]);
    if (has(/ scan /) && !has(/%| (?:can|could|will|if|should|let|need|cant|wait) (?:\w+ )?scan /)) {
      if (has(NEG)) return;
      const i = who[0] ?? (someone || (mine && !iSaw) ? undefined : iSaw ? this.named_() : this.subject === 'i' || p.link === '' && !this.named ? undefined : this.named_());
      if (i !== undefined) {
        this.clear(i, true);
        return;
      }
      if (!someone && !iSaw) this.self(room ?? null, SCAN_TASK);
      return;
    }
    if (has(/ (?:safe|good|legit|fine|valid|chill|cool) /)) {
      const re = has(/ safe /) ? / safe /g : /(?:@\d+|is|was|pretty|be|BE) (?:good|legit|fine|valid|chill|cool) $/g;
      if (re.test(x)) {
        if (has(NEG) || (mine && !who.length)) return;
        const on = lists(new RegExp(re.source));
        const i = on.length || someone ? on : [this.named_()];
        i.forEach((j) => this.clear(j));
        place();
        return;
      }
    }
    const bad = / (?:sus|imp|lying|lie|frame|ATBODY|SELFREPORT|SENSE|evil|bad guy|no alibi|admit|did it|done it|done that|did that)(?= )/.exec(x);
    if (bad) {
      const word = bad[0].trim();
      const before = x.slice(0, bad.index + 1);
      const after = this.people(x.slice(bad.index));
      let on = this.people(before);
      if (word === 'lie' && /^(?: (?:ITS|a|complete|such|pure))* $/.test(before)) {
        // "He wasn't there, that's a lie": we know whose.
        const liar = this.out.find((h) => h.k === 'notIn' || h.k === 'notWith');
        if (!liar && this.told >= 0) return this.accuse(this.told, null);
        return liar && 'who' in liar ? this.accuse(this.l.players.findIndex((q) => q.id === liar.who), null) : this.add({ k: 'disagree' });
      }
      if (NEG.test(before)) {
        if (/ (?:i|me|we) /.test(before) && !on.length) return;
        if (word === 'SENSE' || word === 'ATBODY' || (word === 'lie' && !on.length)) return;
        const i = on.length ? on : after.length ? after : someone ? [] : [this.named_()];
        return i.forEach((j) => this.clear(j));
      }
      // "Red thinks blue is sus" was dealt with; "I am sus of blue" is about blue.
      if (/ (?:i|me|we) (?:\w+ )?$/.test(before) && !after.length) return;
      if (word === 'admit' && after.some((i) => !on.includes(i))) on = [];
      if (!on.length || / (?:i|we) (?:am |is )?$/.test(before)) on = word === 'did it' || word === 'did that' ? on : after;
      if (on.length > 1 && !/^(?: \w+)* (?:@\d+ (?:and )?)+(?:is |was |both |all )*$/.test(before)) on = on.slice(-1);
      if (!on.length && !someone && !/ (?:i|me|we|nobody|everyone|someone) /.test(before)) {
        const short = x.trim().split(' ').length <= 4;
        if (!short || word === 'did it' || word === 'ATBODY' || word === 'SENSE') return;
        on = [(word === 'lying' || word === 'lie') && !this.named ? this.you : this.named ? this.talkedOf() : this.topic >= 0 ? this.topic : word === 'SELFREPORT' ? this.you : -1];
      }
      on.forEach((i) => this.accuse(i, null));
      if (on[0] !== undefined && on[0] >= 0) this.subject = on[0];
      // "Lying about medbay": that's where they weren't.
      if (word === 'lying' || word === 'lie') this.room = room ?? this.room;
      else place();
      return;
    }
    const clash = /@(\d+) story (?:and|or) @(\d+)/.exec(x);
    if (clash) return this.out.some((h) => h.k === 'accuse') ? undefined : this.either([Number(clash[1]), Number(clash[2])]);
    if (who.length && has(/@\d+ (?:\w+ )?story (?:doesnt|dont|isnt|didnt|not|wont|change|keep|is off|makes no)/)) return this.accuse(who[0], null);
    if (has(/ (?:didnt|never|not|wont|dont) (?:\w+ )?report /)) return mine ? undefined : this.accuse(who[0] ?? (someone ? undefined : this.named_()), null);
    if (who.length && this.alive(who[0]) && has(/@\d+ .*(?:near|from|over|on|past|at|with|to|left) (?:\w+ )?body /) && !has(/ (?:found|report) /) && !has(NEG)) {
      this.accuse(who[0], null);
      return place();
    }
    if (has(/ (?:about|called|because|on) @\d+ $/) && has(/ (?:ITS|talk|call|called|press|pressed|discuss) /) && !has(NEG)) return this.accuse(who[0], null);
    if (has(/ funny how @/)) return this.accuse(who[0], null);

    // ---- "it's red", "not red" ----
    const names = '((?:@\\d+ (?:(?:and|or|,) )?)+)';
    const instead = /^ (?:not|ITSNOT) @(\d+) @(\d+) $/.exec(x);
    if (instead) return this.clear(Number(instead[1])), this.accuse(Number(instead[2]), null);
    const mixed = new RegExp(`^(?: (?:ITS|BE|so|and))* ${names}(?:is )?not (?:ITS )?${names}$`).exec(x);
    if (mixed) {
      this.people(mixed[1]).forEach((i) => this.accuse(i, null));
      return this.people(mixed[2]).forEach((i) => this.clear(i));
    }
    if (has(new RegExp(`^(?: (?:and|or|so|but|def|i|say|said))* (?:ITSNOT|CANTBE|not|NOWAY|wasnt|isnt)(?: (?:ITS|BE|it|like|even|is))* ${names}(?:$|either|or|did|$)`)) || (has(/ ITSNOT /) && who.length && !rooms.length)) {
      who.forEach((i) => this.clear(i));
      this.subject = who[0] ?? this.subject;
      return;
    }
    if (who.length && has(/^(?: (?:but|and|so))* @\d+ (?:and @\d+ )*(?:didnt|wouldnt|couldnt|cant|never|CANTBE|isnt|wasnt|havent)(?: (?:have|do|did|done|be|BE|ITS|it|even|hurt|imp|anything|nothing|shit|that|one|the|him|he|@\w+))* $/)) {
      if (this.told === who[0]) {
        // "Red said he was with me and he wasn't"
        const room = this.toldRooms[0];
        this.add(room ? { k: 'notIn', who: this.id(who[0]), room } : { k: 'notWith', who: this.id(who[0]) });
        return this.accuse(who[0], null);
      }
      if (!has(/ (?:do|did) (?:task|%)/) && !has(/^(?: \w+)* @\d+ (?:havent|never) $/)) who.slice(0, 1).forEach((i) => this.clear(i));
      return;
    }
    const its = new RegExp(`^(?: (?:and|so|but|i|me|yes|is|ITS|BE|definitely|only|it))*(?: (?:ITS|BE)) (?:either |between |by )*${names}`).exec(x);
    if (its && !(who.length === 1 && who[0] === this.victim && rooms.length)) {
      const witness = this.sawIt;
      // "Pink was sus but its orange": changed their mind about pink.
      if (p.link === 'but' || p.link === 'CORRECT') this.out = this.out.filter((h) => h.k !== 'accuse' || h.witness);
      this.people(its[1]).forEach((i) => this.accuse(i, witness));
      this.subject = this.people(its[1])[0] ?? null;
      this.sawIt = null;
      return place();
    }
    if (new RegExp(`^ ${names}$`).test(x) && !rooms.length) {
      if (p.t.length && this.only) who.slice(0, 3).forEach((i) => this.accuse(i, this.sawIt));
      if (who[0] !== undefined) this.about(who[0]);
      return;
    }
    if (has(/^ THATSWHY $/)) {
      if (!this.ending) return;
      const i = this.named ? this.talkedOf() : -1;
      return i >= 0 && !this.out.some((h) => h.k === 'self' || ((h.k === 'clear' || h.k === 'with') && h.who === this.id(i))) ? this.accuse(i, null) : undefined;
    }

    // ---- places ----
    if (rooms.length) this.places(p, x, who, rooms, iSaw);
    else if (this.task(x) && !who.length && !someone && !has(NEG) && !has(/ (?:need|have|got|more|left|to|who|last|only|hate|love|is) /)) this.self(null, this.task(x));
    else if (who.length > 1 && has(/ (?:with|together|near) /) && !has(NEG) && !has(/ nobody /)) this.together(who);
    else if (who.length === 1 && iSaw && !has(NEG)) this.subject = who[0];
    if (who.length) this.about(who[who.length > 1 && iSaw ? 1 : 0]);
    // Giving the reason somebody asked for: "because red was in elec right before".
    if (p.link === 'because' && !this.out.some((h) => h.k !== 'saw' && h.k !== 'together') && who.length && !mine && this.first === p) this.accuse(who[0], null);
  }
  private only = false;
  private prev: Part | undefined;
  private ending = false;
  private first: Part | null = null;
  /** Whoever this message is about, if it named anyone. */
  private named_(): number | undefined {
    return typeof this.subject === 'number' ? this.subject : this.named ? this.topic : undefined;
  }
  /** Whoever "that's sus" is about: the last one who did something, or else the first one named. */
  private talkedOf(): number {
    return [this.subject, this.lead, this.topic].find((i): i is number => typeof i === 'number' && this.alive(i)) ?? -1;
  }
  private task(x: string): string | null {
    const m = /%(\d+)/.exec(x);
    return m ? TASK_LIST[Number(m[1])] : / scan /.test(x) ? SCAN_TASK : null;
  }
  private together(who: number[], room?: string): void {
    for (let i = 1; i < Math.min(who.length, 4); i++) this.add({ k: 'together', a: this.id(who[0]), b: this.id(who[i]), ...(room ? { room } : {}) });
    this.subject = who[0];
  }

  private places(p: Part, x0: string, who: number[], all: { id: string; at: number }[], iSaw: boolean): void {
    let x = x0;
    let rooms = all;
    // "In elec, not nav"
    const but = / (?:and )?(?:not|instead of|isnt|wasnt)(?: (?:in|at|near|the|on))* [#T]/.exec(x);
    if (but && /[#]|THERE/.test(x.slice(0, but.index))) {
      x = `${x.slice(0, but.index)} `;
      rooms = this.rooms(x);
    }
    if (!rooms.length) return;
    const has = (re: RegExp) => re.test(x);
    const lead = x.slice(0, Math.max(1, x.search(/#|THERE/)));
    const here = rooms.map((r) => r.id);
    const room = here[0];
    if (new RegExp(` (?:${NOT}|ITSNOT|CANTBE) `).test(lead)) {
      if (who.length && !has(/ saw /) && !/ (?:i|me|we) /.test(lead)) {
        this.add({ k: 'notIn', who: this.id(who[0]), room });
        if (this.told === who[0] && this.toldRooms.includes(room)) this.accuse(who[0], null);
        this.about(who[0]);
      }
      this.room = room;
      return;
    }
    if (has(/ (?:nobody|lights?|doors?|everyone|someone|sabotage|if|task bar|close|closed|call|fix) /) && !who.length) return void (this.room = room);
    const dead = this.victim >= 0 && who.length === 1 && who[0] === this.victim;
    const living = who.filter((i) => i !== this.victim);
    if (has(/ (?:body|dead) /) || (has(/ (?:found|report) /) && !living.length) || (has(/ (?:ITS|it) (?:(?:was|is|in|at|near|on|by|just|over|outside) )*(?:#|THERE)/) && !who.length) || (dead && !iSaw && !has(/ (?:went|left|going|with|near @|ago|alive|follow) /) && !has(/ i /))) {
      if (!(who.length && has(/ found @/) && living.length && !has(/ body /))) {
        this.add({ k: 'body', room });
        this.room = room;
        this.subject = null;
        return;
      }
    }
    const mine = / (?:i|me|we|us|my) /.test(x) && !iSaw;
    if (who.length) {
      if (has(/@\d+ or @/)) return;
      if (mine) {
        for (const r of here.slice(0, 1)) this.self(r, this.task(x));
        // "Red can tell you, we were in admin": we is me and red.
        who.forEach((i) => this.add({ k: 'saw', who: this.id(i), room }));
      } else if (who.length > 1 && has(/ (?:and|with|near|together) /)) this.together(who, room);
      else for (const r of here.slice(0, 2)) {
        this.add({ k: 'saw', who: this.id(who[0]), room: r });
        this.subject = who[0];
      }
      // Not where they said they were.
      if (this.told === who[0] && !this.toldRooms.includes(room)) this.accuse(who[0], null);
      this.about(who[0]);
      this.room = here[here.length - 1];
      return;
    }
    if (/@x/.test(x) || iSaw) return void (this.room = room);
    const plain = x.trim().split(' ').every((w) => /^[#%]/.test(w) || (/ing$/.test(w) && /%/.test(x)) || /^(?:i|me|we|us|am|is|was|were|in|on|at|near|to|from|went|going|left|doing|and|with|scan|task|then|my|alone|both|between|got|by|between|did|finish|start|started|walk|because|outside|THERE|do|there|of|have|side|way|area|back|all|together|along|stay|stayed|for|some|other|task|kept|keep|spawn|spawned|ended|checking|checked|check|watching|passing|pass|past|through|table|towards|toward|into|inside|top|bottom|wall|hallway|#x|try|trying|looking|afk|out|off|so|now|cant|see|first|also|only|by|myself|entered|come|filled|grabbed|picked|turned|accepted|watered|emptied|replaced|had|thru|via|vitals|lights?|map|room)$/.test(w));
    if (mine || ((this.subject === null || this.subject === 'i') && plain)) {
      if (has(/ we /) && this.named && this.topic >= 0) this.with(this.topic, here[here.length - 1]);
      const early = p.link === 'BEFORETHAT' || p.link === 'after';
      const order = has(/ to #\d+ from #/) ? [...here].reverse() : has(/ between /) ? here.slice(0, 1) : here;
      order.forEach((r, i) => this.self(r, i === order.length - 1 ? this.task(x) : null, early));
    } else if (typeof this.subject === 'number' && plain) {
      const dead = this.subject === this.victim && !has(/ (?:went|left|going) /);
      this.add(dead ? { k: 'body', room } : { k: 'saw', who: this.id(this.subject), room });
      if (this.told === this.subject && !this.toldRooms.includes(room)) this.accuse(this.subject, null);
    }
    this.room = here[here.length - 1];
  }
  private toldRooms: string[] = [];
  private readonly engineers = new Set<number>();
}
