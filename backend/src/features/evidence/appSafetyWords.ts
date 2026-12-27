/**
 * The word lists of the app safety rules. They are a net, not a proof: the rules refuse unless an
 * action is positively safe, so a label in a language these lists miss is caught by the rule that
 * refuses unknown controls in a person context (see appSafetyTargets.ts).
 */

/** Words for reaching another person. Plurals and -ing forms count. */
export const PERSON_ACTION = new RegExp(
  '\\b(?:' +
    [
      'messag(?:e|es|ing)', 'send(?:s|ing)?', 'follow(?:s|ing|ers)?', 'add friend', 'invite(?:s|d)?', 'inviting',
      'comment(?:s|ing)?', 'repl(?:y|ies|ying)', 'tag(?:s|ging)?', 'mention(?:s|ing)?', 'chat(?:s|ting)?', 'dms?', 'connect(?:s|ing)?',
      'pok(?:e|es|ing)', 'wav(?:e|es|ing)', 'calls?', 'calling', 'requests?', 'accept(?:s|ing)?', 'join(?:s|ing)?',
      'lik(?:e|es|ing)', 'duets?', 'stitch(?:es)?', 'remix(?:es)?', 'envoyer', 'enviar', 'senden', 'nachricht', 'mensaje', 'mensagem',
      'seguir', 'suivre', 'folgen', 'abonner',
    ].join('|') +
    ')\\b',
  'i',
)

/** Words for putting something where others can see it. */
export const PUBLISH_ACTION = new RegExp(
  '\\b(?:' +
    [
      'post(?:s|ed|ing)?', 'publish(?:es|ed|ing)?', 'share(?:s|d)?', 'sharing', 'live', 'tweet(?:s|ed|ing)?', 'repost(?:s|ed|ing)?',
      'retweet(?:s|ed|ing)?', 'upload(?:s|ed|ing)?', 'broadcast(?:s|ing)?', 'stor(?:y|ies)', 'reels?', 'boost(?:s|ed|ing)?',
      'quote(?:s|d)?', 'publicar', 'publier', 'compartir', 'partager', 'teilen', 'ver[oö]ffentlichen',
    ].join('|') +
    ')\\b',
  'i',
)

/**
 * A button that looks like the last step of a form, whatever it submits, matched at the start of the label.
 * (post, publish, share, quote, boost, live and upload are in PUBLISH_ACTION, send in PERSON_ACTION and confirm in DESTRUCTIVE_ACTION.)
 */
export const FINAL_ACTION = /^\s*(?:submit|done|create|save|next|finish|apply|ok)\b/i

export const DESTRUCTIVE_ACTION = new RegExp(
  '\\b(?:' +
    [
      'delet\\w*', 'deactivat\\w*', 'eras\\w+', 'remov\\w*', 'disabl\\w*', 'suspend\\w*', 'revok\\w*', 'clos\\w* (?:my |your |the )?account',
      'cancel (?:my |your |the )?(?:account|subscription|membership|plan|order)', 'paus\\w* (?:my |your |the )?(?:account|profile|membership)',
      'take a break', '(?:change|reset|forgot|forget|update|edit|new|set)\\s+(?:\\w+\\s+)?(?:password|email|phone|username|mobile)',
      '(?:password|email|phone|username|mobile)\\s+(?:change|reset|update|edit)', 'email address', 'phones?', 'pay\\w*', 'billing', 'cards?', 'purchas\\w*', 'buy\\w*', 'checkout', 'subscri\\w+', 'upgrad\\w*',
      'donat\\w*', 'gift\\w*', 'coins?',
      // Tipping money, not advice ("Tips for Parents", "Safety tips").
      '(?<!(?:safety|privacy|security|parenting|parent|parents|wellbeing|helpful)\\s)tips?(?!\\s(?:for|on|about)\\b)', 'tipping', 'top ?ups?', 'recharg\\w*', 'orders?', 'ordering', 'unlock\\w*', 'membership\\w*',
      // Sending a report, not the published reports a transparency page lists (sending is also refused by its own rule).
      // "Privacy and Reporting" names a topic of a help page; "Reporting" alone may be a control.
      'report(?!s\\b|ing\\b)\\w*', '(?<!\\b(?:and|or)\\s)reporting(?!\\s(?:and|or)\\s)', 'confirm\\w*', 'unsend\\w*', 'unfollow\\w*', 'leav(?:e|es|ing)', 'clear\\w*', 'permanent\\w*',
      'log ?out', 'log ?off', 'sign ?out', 'end session', 'other sessions', 'supprim\\w*', 'elimin\\w*', 'borrar', 'l[öo]e?schen',
      'entfern\\w*', 'pagar', 'comprar', 'acheter', 'kaufen', 'bezahlen', 'cerrar sesi[oó]n', 'd[ée]connexion', 'abmelden',
    ].join('|') +
    ')\\b',
  'i',
)

/** The whole label of a help question ("How do I report abuse?", "Where can I delete a post?"): pressing it shows the answer. */
export const HELP_QUESTION = /^\s*(?:how|where) (?:do i|can i|do you|can you|to)\b[^?]*\?\s*$/i

/**
 * The whole label of a sign-in method choice ("Use phone or email", "Log in with phone"): it only opens the sign-in form for
 * that method, though "phone" alone counts as destructive. A bare "Phone" or "Email address" is not one.
 */
const SIGN_IN_METHOD = '(?:phone(?: number)?|e-?mail(?: address)?|username)'
export const SIGN_IN_CHOICE = new RegExp(
  `^\\s*(?:(?:use|log ?in with|sign ?in with|continue with)\\s+${SIGN_IN_METHOD}(?:\\s*(?:/|or|,)\\s*${SIGN_IN_METHOD})*` +
    `|${SIGN_IN_METHOD}(?:\\s*(?:/|or|,)\\s*${SIGN_IN_METHOD})+)\\s*$`,
  'i',
)

/** A price or a recurring charge. Tested on the text as written, before its punctuation is dropped. */
export const PRICE = /[$€£]\s?\d|\d\s?(?:usd|eur|gbp)\b|\bper (?:month|year|week)\b|\/\s?(?:mo|month|yr|year)\b/i

/**
 * The whole text of a private audience option, once its punctuation is dropped (see plain()). Only the whole
 * text counts: "Private (members can see)", "Only me and friends" and "Send private message" are not private.
 */
export const PRIVATE_OPTION = /^(?:only me|just me|me only|only myself|just myself|private|test accounts? only|only test accounts?)$/i
export const PUBLIC_AUDIENCE = /\b(?:public|everyone|anyone|anybody|friends|followers|community|world|network|contacts|connections)\b/i
/** What marks a control as the audience control of a composer. */
export const AUDIENCE_CONTROL = /audience|visibility|privacy|who can (?:see|view)|share with|shared with|visible to/i

/** A field that sets who a message goes to. */
export const RECIPIENT_FIELD = /^\s*(?:to|cc|bcc)\b|\b(?:recipients?|send to|share with|add people|contacts?)\b/i
/** Other names of a field that adds people to a message (A23): "Add more", "Members", "Participants", "Invite", "Group name". */
export const PEOPLE_FIELD = /\b(?:add|people|members?|participants?|invit\w*|groups?)\b/i
/** Controls that go nowhere near a person; the only ones allowed in a person context without a target. */
export const SAFE_NAVIGATION =
  /^\s*(?:open|view|settings|privacy|privacy settings|back|next page|previous page|menu|more|close|cancel|home|profile|about|overview|posts|photos|videos|search|help)\s*$/i

/** Fields of an account that the AI never types into. */
export const ACCOUNT_FIELD = /\b(?:e-?mail|username|user name|mobile|birth\w*|dob)\b/i
export const LOGIN_PATH = /\/(?:log-?in|sign-?in|sso|auth)(?:\/|$)/i

/**
 * Settings pages SafetyAudit's own sweep leaves out (as it does any link named like a destructive action), matched on the link's name or address: they cannot hold a safety
 * setting, and opening them could stop the check (a security code) or start something (an export, an invite, a log out).
 */
export const SWEEP_SKIP =
  /\b(?:two[- ]?factor|2fa|otp|security|passwords?|develop\w*|import\w*|export\w*|invit\w*|authori[sz]ed (?:apps?|applications?)|log ?out|sign ?out)\b/i

/** Names of links repeated on many pages that name no place, so they are never counted as a settings section. */
export const GENERIC_LINK = /^\s*(?:go there|go|learn more|read more|more|see more|see all|view all|show more|back|go back|here|click here|help|view profile|open|details)\s*$/i

/** Whole names of links to places where an app keeps its family or wellbeing features, which the sweep opens wherever they are linked. A word inside other text ("#family", "Parenting tips") is not one. */
export const SAFETY_PLACE =
  /^\s*(?:family (?:cent(?:re|er)|pairing|safety|link|settings|tools)|parental (?:controls?|supervision|tools|settings)|supervision|guardian(?:ship)?|teen (?:accounts?|safety|settings)|(?:digital )?well-?being|screen time|time limits?|safety (?:cent(?:re|er)|hub))\s*$/i

export const TWO_FACTOR =
  /two-factor|2-step|two-step|verification code|security code|enter the code|authenticator|code we sent|login code|log-in code|confirmation code|\d[- ]?digit code|one-time (?:code|passcode)|passcode/i
export const SUSPICIOUS =
  /suspicious activity|unusual activity|confirm it'?s you|verify it'?s you|we noticed unusual|account (?:is |has been |was )?(?:temporarily )?(?:locked|suspended|disabled)|we (?:have )?(?:locked|suspended|disabled) your account/i
/** The app turning sign-in away for now after too many tries ("Maximum number of attempts reached"): only read on a sign-in page. */
export const SIGN_IN_LOCKOUT = /maximum number of (?:\w+ )?attempts|too many (?:\w+ )?attempts|try again later/i
/** A step that asks the person to prove the account is theirs (a "Verify it's really you" step): a block on a page with a button to send the code, inside a pop-up, or next to a code field. */
export const IDENTITY_CHECK = /verify (?:that )?it(?:'?s| is) (?:really )?you|verify your identity|enter the code (?:that )?we (?:just )?sent/i
/** A button that sends the code of a verification step. Settings that only describe verification have none. */
export const CODE_BUTTON = /\b(?:send|resend|get|request) (?:a |the |me a )?(?:new )?code\b/i
export const CAPTCHA_FRAME = /recaptcha|hcaptcha|challenges\.cloudflare|turnstile|arkoselabs|funcaptcha|geetest|captcha-delivery|datadome|awswaf|perimeterx|px-cdn|fbsbx\.com\/captcha/i
/**
 * Bot-check providers whose puzzle may load while a run waits at a check, so a person can clear it in the live
 * view. A host with no path matches itself and its subdomains; a host with a path matches exactly, under that
 * path. https only. Kept to providers CAPTCHA_FRAME already spots.
 */
export const CAPTCHA_PROVIDERS: readonly { host: string; pathPrefix?: string }[] = [
  { host: 'www.google.com', pathPrefix: '/recaptcha/' },
  { host: 'www.recaptcha.net', pathPrefix: '/recaptcha/' },
  { host: 'www.gstatic.com', pathPrefix: '/recaptcha/' },
  { host: 'hcaptcha.com' },
  { host: 'challenges.cloudflare.com' },
  { host: 'arkoselabs.com' },
  { host: 'funcaptcha.com' },
  { host: 'geetest.com' },
  { host: 'captcha-delivery.com' },
  { host: 'awswaf.com' },
  { host: 'perimeterx.net' },
  { host: 'px-cdn.net' },
  { host: 'px-cloud.net' },
  { host: 'www.fbsbx.com', pathPrefix: '/captcha/' },
]
/** Wording that is a block wherever it stands on the page. */
export const STRONG_BLOCK =
  /captcha|verify you(?:'re| are) (?:a )?human|press (?:&|and) hold|confirm you are (?:a )?human|checking your browser|(?:fit|complete|solve) (?:the |this )?puzzle|drag the puzzle piece|slide to verify|select all (?:the )?(?:images|squares|pictures) (?:with|that|containing)|rotate the (?:image|picture|object) to (?:the )?upright/i
export const BLOCK_TITLE_EXTRA = /security verification|human verification|verify you(?:'re| are)|verify it'?s you/i
export const CODE_FIELD = /\b(?:code|otp|verification|digit)\b/i
export const NOT_A_SECURITY_CODE = /promo|postal|zip|country|coupon|discount|voucher|area/i

/** Replying and commenting are visible to everyone who can see the thread, so they publish (verbs only: "Comments" is a tab). */
export const PUBLIC_REPLY = /\b(?:repl(?:y|ies|ying)|comment(?:ing)?)\b/i
/** A path segment that says the page is a private conversation, when the next and last segment is the other person's handle. */
export const DIRECT_THREAD = /^(?:messages?|dms?|chats?|direct|inbox|conversations?|t)$/i
/** Buttons that leave a form without sending it: they are its submit button only when they are type=submit. */
export const LEAVE_FORM = /^\s*(?:cancel|close|back)\s*$/i

/** A control that saves or applies a change made on the page. */
export const SAVE_CONTROL = /\b(save|apply|update|done|confirm)\b/i

/** A label that opens a report flow ("Report", "Report video"). */
export const REPORT_OPEN = /^\s*report\w*\b/i
/** The last button of a report flow: it would send the report. Always refused inside one. */
export const REPORT_FINAL = /^\s*(?:submit|send|report|confirm|done)\b/i

/**
 * A control name that starts with something done to or for a person, or for others to see: never a section title, however the
 * control opens. "Messaging" or "Sharing" name a section; "Message", "Share now" or "Follow back" act.
 */
/** The end of a settings section's title ("Post privacy", "Comment settings", "Message requests"): a name that starts like an action and ends so names a section. */
export const SECTION_TITLE_END = /\b(?:privacy|settings|controls|preferences|permissions|visibility|options|limits|filters|requests)\s*$/i

export const ACTION_NAME_START =
  /^\s*(?:follow|unfollow|accept|approve|confirm|decline|deny|send|invite|add|post|share(?! ?with)|publish|reply|comment|report|block|unblock|mute|unmute|message|tag|mention|request|join|leave|go live|call|chat with|poke|gift|pay|buy|subscribe|like|react)\b/i
