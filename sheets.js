// The piano writes a question at the end of this page's address, such as #ask.1x2.what=search&title=moonlight&page=0
// and reads the answer there: #got.1x2.ok.<the site's answer in base64>. "wait" comes with the seconds to wait, "error" with a reason.
// Like the piano, it asks for one thing at a time, with a pause after it, and only so often.
const site = 'https://vp-sheets.arijan.dev/api/', collections = 'https://api.trello.com/1/boards/';
const pause = 1000, perMinute = 20, perHour = 240;
const asked = [];
let quietUntil = 0, queue = Promise.resolve();

function answer( id, state, text ) {
	const bytes = new TextEncoder().encode( text );
	let letters = '';
	for ( let i = 0; i < bytes.length; i += 8192 ) letters += String.fromCharCode( ...bytes.subarray( i, i + 8192 ) );
	location.replace( `#got.${ id }.${ state }.` + btoa( letters ).replace( /\+/g, '-' ).replace( /\//g, '_' ).replace( /=+$/, '' ) );
}

// Only what the piano needs
function addressOf( question ) {
	const parts = new URLSearchParams( question );
	const what = parts.get( 'what' );
	if ( what === 'count' || what === 'trellos' ) return site + what;
	const isLink = text => /^[A-Za-z0-9]{6,12}$/.test( text );
	if ( what === 'sheet' && isLink( parts.get( 'shortlink' ) ) ) return site + 'sheet?shortlink=' + parts.get( 'shortlink' );
	if ( what === 'cards' && isLink( parts.get( 'trello' ) ) ) return collections + parts.get( 'trello' ) + '/cards?fields=shortLink,name,labels';
	if ( what !== 'search' || !/^\d{1,6}$/.test( parts.get( 'page' ) ) ) return null;
	const search = new URLSearchParams( { page: parts.get( 'page' ) } );
	if ( [ 'rating', 'favorites' ].includes( parts.get( 'order' ) ) ) search.set( 'order', parts.get( 'order' ) );
	if ( isLink( parts.get( 'trello' ) ) ) search.set( 'trello', parts.get( 'trello' ) );
	if ( /^\d{1,2}$/.test( parts.get( 'count' ) ) ) search.set( 'count', Math.min( 50, parts.get( 'count' ) ) );
	for ( const name of [ 'title', 'label', 'board' ] )
		if ( parts.get( name )?.trim() ) search.set( name, parts.get( name ).trim().slice( 0, 100 ) );
	return site + 'search?' + search;
}

// All sheets of a collection: a line for each with its short name and its title, and then the colour and the name of every label
function linesOf( cards ) {
	const plain = text => ( text ?? '' ).replace( /\s+/g, ' ' ).trim();
	return cards.map( card => [ card.shortLink, plain( card.name ), ...card.labels.filter( label => plain( label.name ) ).flatMap( label => [ plain( label.color ), plain( label.name ) ] ) ].join( '\t' ) + '\n' ).join( '' );
}

function secondsToWait() {
	const now = Date.now();
	while ( asked.length && now - asked[0] > 3600e3 ) asked.shift();
	let wait = quietUntil - now;
	if ( asked.length >= perHour ) wait = Math.max( wait, 3600e3 - ( now - asked[ asked.length - perHour ] ) );
	if ( asked.length >= perMinute ) wait = Math.max( wait, 60e3 - ( now - asked[ asked.length - perMinute ] ) );
	return Math.ceil( wait / 1000 );
}

async function ask( id, question ) {
	if ( question === 'what=hello' ) return answer( id, 'ok', '2' );
	const address = addressOf( question );
	if ( !address ) return answer( id, 'error', 'This page does not know how to do that.' );
	if ( secondsToWait() > 0 ) return answer( id, 'wait', String( secondsToWait() ) );
	const rest = asked.length ? pause - ( Date.now() - asked[ asked.length - 1 ] ) : 0;
	if ( rest > 0 ) await new Promise( done => setTimeout( done, rest ) );
	asked.push( Date.now() );
	try {
		const got = await fetch( address, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout( 15000 ) } );
		if ( got.status === 429 || got.status === 503 ) {
			quietUntil = Date.now() + 60e3;
			answer( id, 'wait', '60' );
		}
		else if ( got.ok ) answer( id, 'ok', address.startsWith( collections ) ? linesOf( await got.json() ) : await got.text() );
		else answer( id, 'error', got.status === 404 ? "It isn't there anymore." : `The site has a problem right now (${ got.status }).` );
	}
	catch {
		answer( id, 'error', "The site can't be reached. Is the internet working?" );
	}
}

function look() {
	const found = location.hash.match( /^#ask\.([0-9x]{1,24})\.(.*)$/ );
	if ( found ) queue = queue.then( () => ask( found[1], found[2] ) );
}

addEventListener( 'hashchange', look );
look();
