// The game's side. The piano's script and this page talk through the end of the page's address, which is all a script can see of it:
//   the script   #open.<anything>.<room>.<key>  wait for the player's browser, in the room from last time if there is one
//                #back.<tries>.<room>.<key>     look whether the page from last time is still open in the browser
//                #give.<file>.<at>.<count>      so many bytes of a file, from there on
//                #done.<file>.<yes|no>.<text>   what became of it
//                #wait.<file>                   someone plays, so the file has to wait for a moment
//                #midi.<on|off>.<keys|still>    whether the piano listens to MIDI, for the page in the browser to say, and whether the keys of
//                                               the computer are played right now, so that an analog keyboard may tell how fast they go down
//   this page    #room.<room>.<key>             what the address for the browser has to end with
//                #ready.<count>                 the browser is there, and so many files came
//                #here.<file>.<size>.<kind>.<name>    the kind is text, file, or page when more of the same files follow
//                #part.<file>.<at>.<bytes in base64>
//                #busy   the file waits, and only notes come
//                #lost   the browser went away, and this waits for it      #asleep   it stopped waiting      #away   nobody is there
// While the browser is there, what this page writes ends with the notes from its MIDI keyboards:
//   /<session>.<how many there were>.<the last of them in base64, five bytes each>.<names of the keyboards, and in a second line the analog one>
// A strike on an analog keyboard is one of them too: 0xa0, the number of its key, and how fast it went down.
// A browser only takes 200 new addresses in ten seconds, and leaves out the rest until those are over. So this looks at how many there were
// in the last ten seconds, whenever those began. Keys that go down are written at once as long as there are plenty left, and everything else
// goes along with them or follows a little later. The piano knows from the times when each of them has its turn.
( () => {
	const minutes = 20, fewest = 96, mostNotes = 1500, overlap = 600, size = 5, most = 196, span = 10100;
	const asks = [ 'open', 'back', 'give', 'done', 'wait', 'midi' ];
	const files = [];
	let room = '', key = '', link = null, count = 0, waiting = null, state = '';
	let session = '', played = 0, keyboards = '', isPedalDown = false;
	let shown = '', written = '', planned = 0, plannedAt = Infinity;
	const notes = new Uint8Array( mostNotes * size ), told = [];
	const spent = [], calm = .05, fast = .3, more = 1.5, gather = 1;

	// When the next change may be. steady is how far apart they have to be if they never stop, so that there is always one for the next key.
	// Keys may come faster than that while there are plenty left
	function timeFor( isHasty ) {
		const now = performance.now();
		while ( spent.length && spent[0] <= now - span ) spent.shift();
		const left = most - spent.length;
		let steady = 16;
		for ( let i = 0; i < spent.length; i++ ) steady = Math.max( steady, ( spent[i] + span - now ) / ( left + i + 1 ) );
		const share = left / most, haste = Math.min( 1, Math.max( 0, ( fast - share ) / ( fast - calm ) ) );
		const apart = isHasty ? Math.max( 16, steady * haste ) : Math.max( 60, steady * more );
		return Math.max( now + ( isHasty ? gather : 12 ), ( spent.at( -1 ) ?? -span ) + apart );
	}

	// The piano may miss a few changes when its game is slow, so everything from the last half second or so goes along each time
	function latest() {
		const now = performance.now();
		while ( told.length > 1 && told[1].at < now - overlap ) told.shift();
		const count = Math.min( played, mostNotes, Math.max( fewest, played - ( told[0]?.played ?? played ) ) );
		told.push( { at: now, played } );
		const bytes = new Uint8Array( count * size ), from = ( played - count ) % mostNotes, first = Math.min( count, mostNotes - from );
		bytes.set( notes.subarray( from * size, ( from + first ) * size ) );
		bytes.set( notes.subarray( 0, ( count - first ) * size ), first * size );
		return bytes;
	}

	function say( text ) {
		clearTimeout( planned );
		plannedAt = Infinity;
		shown = text;
		const before = location.hash;
		written = '#' + text + ( link?.isOpen ? `/${ session }.${ played }.${ PianoLink.toText( latest() ) }.${ encodeURIComponent( keyboards ) }` : '' );
		if ( written === before ) return;
		spent.push( performance.now() );
		location.replace( written );
		if ( location.hash !== before ) written = location.hash;
		else {
			// The browser left it out after all
			plannedAt = performance.now() + 250;
			planned = setTimeout( repeat, 250 );
		}
	}

	function show() {
		const file = files[0];
		say( file ? `here.${ file.number }.${ file.bytes.length }.${ [ 'text', 'page' ].includes( file.kind ) ? file.kind : 'file' }.${ encodeURIComponent( file.name ) }` : state );
	}

	function set( to ) {
		state = to;
		if ( !files.length ) show();
	}

	function enter( oldRoom, oldKey ) {
		const isOld = PianoLink.isRoom( oldRoom, oldKey );
		if ( room && ( !isOld || oldRoom === room ) ) return;
		room = isOld ? oldRoom : PianoLink.newRoom();
		key = isOld ? oldKey : PianoLink.newKey();
	}

	function open( oldRoom, oldKey ) {
		enter( oldRoom, oldKey );

		// There may still be an older page in the browser. The one that is about to open takes its place
		if ( link?.isOpen ) link.close();
		else wait();
		set( `room.${ room }.${ key }` );
	}

	// While nobody sits here, the page in the browser waits in a room of its own. It needs a few seconds to notice that a game is gone
	async function back( tries, oldRoom, oldKey ) {
		enter( oldRoom, oldKey );
		set( 'calling' );
		for ( let left = tries; left > 0 && !link?.isOpen; left-- ) {
			try { return joined( await PianoLink.call( room + 'b', key, 'game' ) ); }
			catch { if ( left > 1 ) await PianoLink.sleep( 2000 ); }
		}
		if ( !link?.isOpen ) set( 'away' );
	}

	function write( isHasty ) {
		// Pieces of a file are long, and the next one comes in a moment
		if ( shown.startsWith( 'part.' ) ) return;
		const at = timeFor( isHasty );
		if ( at >= plannedAt ) return;
		clearTimeout( planned );
		plannedAt = at;
		const wait = at - performance.now();
		if ( wait < 1 ) repeat();
		else planned = setTimeout( repeat, wait );
	}

	// The script may have asked for something this very moment
	function repeat() {
		plannedAt = Infinity;
		const isAsked = location.hash !== written && asks.includes( location.hash.slice( 1 ).split( '.' )[0] );
		if ( isAsked ) look();
		else say( shown );
	}

	// Keys going down can't wait, and neither can the sustain pedal, which has to catch what the keys let go of
	const isUrgent = more => {
		let isSo = false;
		for ( let i = 0; i < more.length; i += size ) {
			const kind = more[i] & 0xf0, isDown = more[i + 2] >= 64;
			if ( ( kind === 0x90 || kind === 0xa0 ) && more[i + 2] > 0 ) isSo = true;
			if ( kind !== 0xb0 || more[i + 1] !== 64 || isDown === isPedalDown ) continue;
			isPedalDown = isDown;
			isSo = true;
		}
		return isSo;
	};

	function joined( found ) {
		link = found;
		session = PianoLink.newRoom().slice( 0, 8 );
		played = 0;
		told.length = 0;
		keyboards = '';
		link.took = file => new Promise( done => {
			files.push( { ...file, number: ++count, done } );
			if ( files.length === 1 ) show();
		} );
		link.played = more => {
			if ( !more.length || more.length % size ) return;
			for ( let i = 0; i < more.length; i += size ) notes.set( more.subarray( i, i + size ), played++ % mostNotes * size );
			write( isUrgent( more ) );
		};
		link.told = note => {
			if ( typeof note.keyboards !== 'string' ) return;
			keyboards = note.keyboards.slice( 0, 120 ) + ( typeof note.analog === 'string' && note.analog ? '\n' + note.analog.slice( 0, 80 ) : '' );
			write( true );
		};
		link.lost = () => {
			// It may only be loading again
			set( 'lost' );
			wait();
		};
		set( `ready.${ count }` );
		setTimeout( () => found.isOpen && found.tell( { version: PianoLink.version } ), 500 );
	}

	async function wait() {
		if ( waiting?.room === room ) return;
		waiting?.stop.abort();
		const mine = waiting = { room, stop: new AbortController() };
		const found = await PianoLink.wait( room, key, minutes, { stop: mine.stop.signal } );
		if ( waiting !== mine ) return found?.close();
		waiting = null;
		if ( found ) joined( found );
		else if ( !link?.isOpen ) set( 'asleep' );
	}

	function look() {
		if ( location.hash === written ) return;
		const [ what, number, first, ...rest ] = location.hash.slice( 1 ).split( '.' ), second = rest.join( '.' );
		if ( what === 'open' ) return open( first, second );
		if ( what === 'back' ) return back( Number( number ), first, second );
		if ( what === 'midi' ) {
			link?.tell( { midi: number === 'on', keys: first === 'keys', version: PianoLink.version } );
			return show();
		}
		if ( what === 'wait' ) return say( 'busy' );
		const file = files[0];
		if ( what !== 'give' && what !== 'done' ) return;
		if ( !file || Number( number ) !== file.number ) return show();
		if ( what === 'give' ) say( `part.${ file.number }.${ first }.${ PianoLink.toText( file.bytes.subarray( Number( first ), Number( first ) + Number( second ) ) ) }` );
		else if ( what === 'done' ) {
			files.shift();
			state = link?.isOpen ? `ready.${ count }` : state;
			file.done( { ok: first === 'yes', text: decodeURIComponent( second ) } );
			show();
		}
	}

	addEventListener( 'hashchange', look );
	look();
} )();
