// The page for the player's own browser. MIDI keyboards and what is dropped here go to the piano through the link in link.js
const pick = id => document.getElementById( id );
const pictures = [ 'png', 'jpg', 'jpeg', 'webp', 'bmp' ];
const endingOf = name => /\.([a-z0-9]+)$/i.exec( name )?.[1].toLowerCase() ?? '';
let link = null, isCalling = false;

// ---------------------------------------------------------------- the piano

// The game writes who to call behind the #. It's kept for the next time, but not in the address
const address = /^#room\.([^.]+)\.([^.]+)$/.exec( location.hash );
if ( address && PianoLink.isRoom( address[1], address[2] ) ) localStorage.setItem( 'piano', address[1] + '.' + address[2] );
if ( location.hash ) history.replaceState( null, '', location.pathname + location.search );
const [ room, key ] = ( localStorage.getItem( 'piano' ) ?? '' ).split( '.' );
let resting = null, playNote = () => {}, isElsewhere = false;

function say( kind, text, why = '' ) {
	pick( 'state' ).className = kind;
	pick( 'state' ).textContent = text;
	pick( 'help' ).hidden = !why;
	pick( 'why' ).textContent = why;
	pick( 'again' ).hidden = !room;
}

// The game needs a moment to be back when this page was loaded again
async function reach( tries ) {
	for ( let left = tries; ; left-- ) {
		try { return await PianoLink.call( room, key ); }
		catch ( problem ) { if ( problem.message !== 'away' || left < 2 ) throw problem; }
		await PianoLink.sleep( 1200 );
	}
}

function joined( found ) {
	resting?.abort();
	resting = null;
	if ( link ) link.lost = () => {};
	link?.close();
	link = found;
	playNote = link.openNotes();
	link.lost = () => {
		pick( 'muted' ).hidden = true;
		PianoAnalog.isWanted = false;
		if ( isElsewhere ) return;
		rest();

		// When the PC slept, for example, the piano is still there and waits too
		setTimeout( () => !isElsewhere && connect( 1 ), 8000 );
	};
	link.told = note => {
		if ( 'midi' in note ) pick( 'muted' ).hidden = note.midi !== false || !PianoKeyboards.list().length;
		if ( 'keys' in note ) PianoAnalog.isWanted = note.keys === true;
		if ( note.version > PianoLink.version ) renew();
	};
	say( 'on', 'Connected to your piano' );
	showKeyboards();
	for ( const entry of waiting.splice( 0 ) ) deliver( entry );
}

// This page may stay open for days, and the game always takes the newest one. Browsers keep the old one for ten minutes, so once is enough
function renew() {
	const last = Number( sessionStorage.getItem( 'piano-renewed' ) );
	if ( Date.now() - last < 600000 || document.querySelector( 'li' ) || hasSong() ) return;
	sessionStorage.setItem( 'piano-renewed', Date.now() );
	location.reload();
}

// Waits for the next time someone sits down at the piano with MIDI switched on, or opens this page from there
async function rest() {
	say( 'busy', 'Waiting for your piano', 'Sit down at the piano. With MIDI or an analog keyboard switched on there, it finds this page by itself, and otherwise when you click Create in Sheets.' );
	if ( resting ) return;
	const stop = resting = new AbortController();
	const found = await PianoLink.wait( room + 'b', key, 14 * 24 * 60, { side: 'browser', stop: stop.signal, isPatient: true } );
	if ( stop.signal.aborted ) return found?.close();
	resting = null;
	if ( found ) joined( found );
	else say( 'off', 'Not connected', 'This page has waited for a long time.' );
}

async function connect( tries = 4 ) {
	if ( isCalling || link?.isOpen ) return;
	if ( !room ) return say( 'off', 'No piano', 'Open this page from the game once, and it knows your piano: sit down at it and switch MIDI on, or click Create in Sheets. The converter below also works without it.' );
	isCalling = true;
	isElsewhere = false;
	tabs?.postMessage( 'here' );
	say( 'busy', 'Looking for the piano' );
	try {
		const found = await reach( tries );
		if ( isElsewhere ) found.close();
		else joined( found );
	}
	catch ( problem ) {
		if ( isElsewhere ) return;
		if ( problem.message === 'away' && !link?.isOpen ) rest();
		else if ( !link?.isOpen ) say( 'off', 'Not connected', {
			service: "The meeting service that introduces this page to the game can't be reached. Are you online?",
			stranger: "Something answered that isn't your piano, so nothing was sent."
		}[problem.message] ?? 'The browser and the game found each other but something keeps them apart, mostly a firewall or a VPN.' );
	}
	finally {
		isCalling = false;
	}
}

// Only the page that was opened last has the piano
const tabs = 'BroadcastChannel' in window ? new BroadcastChannel( 'piano-helper' ) : null;
if ( tabs ) tabs.onmessage = () => {
	isElsewhere = true;
	resting?.abort();
	resting = null;
	link?.close();
	say( 'off', 'Open in another tab', 'This page was opened a second time, and the other one has the piano now.' );
};
addEventListener( 'online', () => !isElsewhere && room && connect( 1 ) );

// ---------------------------------------------------------------- MIDI keyboards

const keyNames = [ 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B' ], pedalNames = { 64: 'Sustain pedal', 66: 'Sostenuto pedal', 67: 'Soft pedal' };
let lastPlayed = '', isDrawing = false;

PianoKeyboards.play = bytes => playNote( bytes );
PianoKeyboards.heard = ( isPedal, number, strength ) =>
	tellPlayed( isPedal ? `${ pedalNames[number] } ${ strength }` : `${ keyNames[number % 12] }${ Math.floor( number / 12 ) - 1 }, strength ${ strength }` );
PianoAnalog.struck = ( key, strength, time ) => {
	const ms = Math.round( time ) & 0xffff;
	playNote( Uint8Array.of( 0xa0, key, strength, ms & 255, ms >> 8 ) );
};
PianoAnalog.heard = ( key, strength ) => tellPlayed( `Key ${ key }, strength ${ strength }` );

function tellPlayed( text ) {
	lastPlayed = text;
	if ( isDrawing || document.hidden ) return;
	isDrawing = true;
	requestAnimationFrame( () => {
		isDrawing = false;
		pick( 'played' ).textContent = lastPlayed;
	} );
}

function showKeyboards() {
	const list = PianoKeyboards.list(), isOn = PianoKeyboards.isOn(), analog = PianoAnalog.list();
	pick( 'allow' ).hidden = isOn || !PianoKeyboards.canAsk;
	pick( 'analog' ).hidden = !PianoAnalog.canAsk;
	pick( 'analogState' ).hidden = !analog.length;
	const rows = [ ...list.map( one => [ one, PianoKeyboards ] ), ...analog.map( one => [ one, PianoAnalog ] ) ];
	pick( 'keyboards' ).replaceChildren( ...rows.map( ( [ one, owner ] ) => {
		const row = document.createElement( 'label' ), box = document.createElement( 'input' ), name = document.createElement( 'span' ), about = document.createElement( 'span' );
		box.type = 'checkbox';
		box.checked = one.isOn;
		box.onchange = () => owner.set( one.name, box.checked );
		name.textContent = one.name;
		about.className = 'about';
		about.textContent = one.isOn && one.isBusy ? 'Another program is using it. Close that and plug it in again.' : one.isOn && one.about || '';
		row.append( box, name, about );
		return row;
	} ) );
	pick( 'midiState' ).textContent = !PianoKeyboards.canAsk ? "This browser can't read MIDI keyboards." : !isOn ? 'Your browser asks you to allow it.'
		: !list.length ? 'No keyboard found. Plug it in and switch it on, and it shows up here.' : 'Keep this page open while you play. It can be behind the game.';
	playNote( JSON.stringify( { keyboards: PianoKeyboards.names(), analog: PianoAnalog.names() } ) );
}
PianoKeyboards.changed = PianoAnalog.changed = showKeyboards;
pick( 'analog' ).onclick = async () => {
	try { if ( !await PianoAnalog.ask() ) pick( 'played' ).textContent = "That one doesn't tell how fast its keys go down."; }
	catch { /* the player closed the list */ }
};
PianoAnalog.start();

async function startKeyboards() {
	try { await PianoKeyboards.start(); }
	catch {
		showKeyboards();
		pick( 'midiState' ).textContent = "The browser doesn't allow it. Click the icon in front of this page's address, allow MIDI, and load the page again.";
	}
}
pick( 'allow' ).onclick = startKeyboards;
showKeyboards();
PianoKeyboards.mayStart().then( may => may && startKeyboards() );

// ---------------------------------------------------------------- files

const waiting = [];

function addRow( name ) {
	const row = document.createElement( 'li' );
	row.innerHTML = '<span class="name"></span><span class="about"></span><progress max="1" value="0"></progress>';
	row.querySelector( '.name' ).textContent = name;
	pick( 'list' ).prepend( row );
	const tell = ( about, kind = '' ) => {
		row.querySelector( '.about' ).textContent = about;
		row.className = kind;
		row.querySelector( 'progress' ).hidden = kind !== '';
	};
	const offer = ( words, click ) => {
		const button = document.createElement( 'button' );
		button.textContent = words;
		button.onclick = click;
		row.append( button );
	};
	return { tell, offer, moved: share => row.querySelector( 'progress' ).value = share };
}

function send( kind, name, bytes, row = addRow( name ) ) {
	const entry = { kind, name, bytes, row };
	if ( link?.isOpen ) return deliver( entry );
	row.tell( 'Waits for the piano' );
	waiting.push( entry );
	connect();
}

async function deliver( { kind, name, bytes, row } ) {
	row.tell( 'On its way' );
	const via = link, answer = await via.send( { kind, name, bytes }, row.moved );

	// It goes on when the piano is back
	if ( !answer.ok && !via.isOpen ) return send( kind, name, bytes, row );

	row.tell( answer.text || ( answer.ok ? 'Added' : "That didn't work" ), answer.ok ? 'good' : 'bad' );
}

// The piano can open some kinds of pictures. A browser knows more of them, and makes one of those from them
async function asPng( file ) {
	const picture = await createImageBitmap( file );
	const canvas = document.createElement( 'canvas' );
	canvas.width = picture.width;
	canvas.height = picture.height;
	canvas.getContext( '2d' ).drawImage( picture, 0, 0 );
	return new Promise( done => canvas.toBlob( done, 'image/png' ) );
}

// What to send for a file, or nothing when it became a row that says why not
async function read( file, name ) {
	const ending = endingOf( name );
	const row = addRow( name );
	const bytesOf = async blob => new Uint8Array( await blob.arrayBuffer() );
	try {
		if ( file.size > PianoLink.mostBytes ) row.tell( `Too big, more than ${ PianoLink.mostBytes >> 20 } MB`, 'bad' );
		else if ( [ 'mid', 'midi', 'json' ].includes( ending ) ) {
			if ( ending === 'json' ? await isSaved( file ) : await isMidi( file ) ) return { song: file, name, row };
			row.tell( ending === 'json' ? "This isn't a sheet from the converter" : "This isn't a MIDI file", 'bad' );
		}
		else if ( ending === 'txt' || file.type === 'text/plain' ) return { kind: 'text', name, bytes: new TextEncoder().encode( await file.text() ), row };
		else if ( ending === 'pdf' || pictures.includes( ending ) ) return { kind: 'file', name, bytes: await bytesOf( file ), row };
		else if ( file.type.startsWith( 'image/' ) ) return { kind: 'file', name: name.replace( /\.[a-z0-9]+$/i, '' ) + '.png', bytes: await bytesOf( await asPng( file ) ), row };
		else row.tell( 'The piano has no use for this kind of file', 'bad' );
	}
	catch {
		row.tell( "It can't be read", 'bad' );
	}
}

// The piano opens the last one, with all its pages
async function sendAll( entries ) {
	const files = entries.filter( entry => entry?.bytes );
	const last = files.findLastIndex( entry => entry.kind === 'file' );
	files.forEach( ( entry, at ) => send( entry.kind === 'file' && at < last ? 'page' : entry.kind, entry.name, entry.bytes, entry.row ) );
}

async function add( files ) {
	// By name, so that pages arrive in their order
	files.sort( ( a, b ) => a.name.localeCompare( b.name, undefined, { numeric: true } ) );
	const entries = [];
	for ( const file of files ) entries.push( await read( file, /^image\.\w+$/.test( file.name ) ? 'Pasted picture.' + endingOf( file.name ) : file.name ) );
	sendAll( entries );

	// One of them is opened, and the others when they are clicked
	const songs = entries.filter( entry => entry?.song );
	songs.forEach( ( { song, name, row }, at ) => {
		row.tell( 'For the converter', 'good' );
		if ( songs.length > 1 ) row.offer( 'Open in the converter', () => convert( song, name, row ) );
		if ( !at ) convert( song, name, row );
	} );
}

// What is dropped on the converter belongs to it and can't be read any more once that is replaced by a fresh one. A copy belongs to this page
function take( data ) {
	const files = [ ...data.files ].map( file => structuredClone( file ) ), text = data.getData( 'text/plain' );
	if ( files.length ) add( files );
	else if ( /^https?:\/\/\S+$/.test( text.trim() ) ) addRow( text.trim() ).tell( 'Links: drop them on Sheets in the game, or save the file first', 'bad' );
	else if ( text.trim() ) send( 'text', text.trim().split( '\n' )[0].slice( 0, 60 ), new TextEncoder().encode( text ) );
}

let over = 0;
const mark = isOver => document.body.classList.toggle( 'over', isOver );
const dragged = {
	dragenter: () => mark( ++over > 0 ),
	dragleave: () => mark( ( over = Math.max( 0, over - 1 ) ) > 0 ),
	dragover: event => event.preventDefault(),
	drop: event => {
		event.preventDefault();
		mark( ( over = 0 ) > 0 );
		take( event.dataTransfer );
	}
};
for ( const name in dragged ) addEventListener( name, dragged[name] );
addEventListener( 'paste', event => {
	if ( event.target.matches?.( 'input' ) ) return;
	take( event.clipboardData );
} );
pick( 'choose' ).onclick = () => pick( 'files' ).click();
pick( 'files' ).onchange = () => {
	add( [ ...pick( 'files' ).files ] );
	pick( 'files' ).value = '';
};
pick( 'again' ).onclick = () => connect();

// ---------------------------------------------------------------- the converter

// The folder converter is a copy of https://midi-converter.arijan.dev without any changes, so that it can be replaced by a newer one at any time.
// Everything here works from the outside: a file goes into its file box, and what its own buttons save or copy is taken for the piano
const studio = pick( 'studio' ), inStudio = kind => studio.querySelector( '.' + kind );
let frame = null, taken = null, opened = null, isMaking = false;

const isMidi = async file => new TextDecoder( 'latin1' ).decode( await file.slice( 0, 4 ).arrayBuffer() ) === 'MThd';
async function isSaved( file ) {
	try { return Array.isArray( Object.keys( JSON.parse( await file.text() ).data ) ); }
	catch { return false; }
}

// Some are there twice, and the hidden ones are for something else
const button = words => [ ...frame.contentDocument.querySelectorAll( 'button' ) ].find( button => button.getClientRects().length && button.textContent.trim().startsWith( words ) );
const hasSong = () => Boolean( frame?.contentDocument && button( 'Download Image' ) );

// Files can also be opened with the converter's own buttons
function showStudio() {
	for ( const kind of [ 'picture', 'text' ] ) inStudio( kind ).disabled = isMaking || !hasSong();
}

async function until( found, time ) {
	for ( const end = Date.now() + time; Date.now() < end; ) {
		const result = found();
		if ( result ) return result;
		await PianoLink.sleep( 60 );
	}
	return null;
}

function tellStudio( text ) {
	inStudio( 'said' ).textContent = text;
	inStudio( 'said' ).hidden = !text;
}

// A fresh one for every file. The converter keeps the sheets it had open under "Load saved"
async function load() {
	frame?.remove();
	const mine = frame = document.createElement( 'iframe' );
	frame.title = 'midi-converter';
	frame.src = 'converter/index.html';

	// Until it's ready, this page takes what is dropped there. The browser would open the file in its place
	frame.style.pointerEvents = 'none';
	const loaded = new Promise( done => frame.onload = done );
	studio.append( frame );
	await Promise.race( [ loaded, PianoLink.sleep( 20000 ) ] );
	if ( mine !== frame ) return;
	const inside = frame.contentWindow, made = new Map();
	for ( const name of [ 'dragenter', 'dragleave', 'dragover', 'drop' ] ) inside.addEventListener( name, event => {
		event.stopPropagation();
		dragged[name]( event );
	}, true );

	// Its own file box
	inside.document.addEventListener( 'change', event => {
		if ( event.isTrusted && event.target.type === 'file' && event.target.files[0] ) nameSong( event.target.files[0].name );
	}, true );

	// What it saves is a link to something it made, which it clicks by itself
	const { createObjectURL, revokeObjectURL } = inside.URL, click = inside.HTMLAnchorElement.prototype.click;
	inside.URL.createObjectURL = thing => {
		const url = createObjectURL.call( inside.URL, thing );
		made.set( url, thing );
		return url;
	};
	inside.URL.revokeObjectURL = url => {
		made.delete( url );
		revokeObjectURL.call( inside.URL, url );
	};
	inside.HTMLAnchorElement.prototype.click = function () {
		if ( taken && this.download && made.has( this.href ) ) taken( made.get( this.href ) );
		else click.call( this );
	};
	frame.style.pointerEvents = '';
	const board = inside.navigator.clipboard, writeText = board?.writeText;
	if ( board ) board.writeText = text => {
		if ( !taken ) return writeText.call( board, text );
		taken( text );
		return Promise.resolve();
	};
}

const nameSong = name => inStudio( 'name' ).textContent = name.replace( /\.(midi?|json)$/i, '' );

async function convert( file, name, row ) {
	nameSong( name );
	tellStudio( 'Opening it…' );
	opened?.tell( 'For the converter', 'good' );
	opened = row;
	row.tell( 'Opens in the converter' );
	await load();
	const box = await until( () => frame.contentDocument?.querySelector( 'input[type=file]' ), 8000 );
	if ( box ) {
		const data = new frame.contentWindow.DataTransfer();
		data.items.add( new frame.contentWindow.File( [ await file.arrayBuffer() ], name, { type: /json$/i.test( name ) ? 'application/json' : 'audio/midi' } ) );
		box.files = data.files;
		box.dispatchEvent( new frame.contentWindow.Event( 'change', { bubbles: true } ) );
	}

	// It asks what to do with a sheet that it still has from before
	const asks = () => frame.contentDocument.querySelector( 'dialog[open]' );
	let isOpen = box && await until( () => button( 'Download Image' ) || asks(), 15000 );
	if ( isOpen && !button( 'Download Image' ) ) {
		const mine = frame;
		tellStudio( 'It still has this one from before. Choose below which one you want.' );
		studio.scrollIntoView( { behavior: 'smooth' } );
		isOpen = await until( () => mine !== frame || button( 'Download Image' ), 600000 );
		if ( mine !== frame ) return;
	}

	tellStudio( isOpen ? '' : "The converter can't open this file." );
	row.tell( isOpen ? 'Open in the converter below' : "The converter can't open it", isOpen ? 'good' : 'bad' );
	showStudio();
	studio.scrollIntoView( { behavior: 'smooth' } );
}

// Presses one of its buttons and takes what comes from it
async function takeFrom( words ) {
	const its = button( words );
	if ( !its ) throw new Error( `The converter has no "${ words }" any more. Save the sheet in it, and drop the file here.` );
	const thing = new Promise( done => taken = done );
	try {
		its.click();
		const result = await Promise.race( [ thing, PianoLink.sleep( 90000 ) ] );
		if ( !result ) throw new Error( "The converter didn't make one. Try it once more." );
		return result;
	}
	finally {
		taken = null;
	}
}

const pressed = ( kind, work ) => inStudio( kind ).onclick = async () => {
	isMaking = true;
	showStudio();
	tellStudio( 'Making it…' );
	try {
		await work( inStudio( 'name' ).textContent || 'My sheet' );
		tellStudio( link?.isOpen ? 'Sent to the piano' : 'It goes to the piano as soon as that is connected' );
	}
	catch ( problem ) {
		tellStudio( problem.message );
	}
	isMaking = false;
	showStudio();
};
pressed( 'picture', async title => {
	const picture = await takeFrom( 'Download Image' );
	send( 'file', title + '.png', new Uint8Array( await picture.arrayBuffer() ) );
} );
pressed( 'text', async title => send( 'text', title + ' as text', new TextEncoder().encode( `${ title }\n${ await takeFrom( 'Copy Text' ) }` ) ) );
setInterval( () => document.hidden || showStudio(), 500 );

load();
connect();
