// MIDI keyboards in the browser. What the piano can use of them, which is keys and its three pedals, goes to play() right away, five
// bytes for each event: the three of the keyboard and when it came, in milliseconds that start anew at 65536. Everything else that keyboards send all the time stays here.
const PianoKeyboards = ( () => {
	const pedals = [ 64, 66, 67 ], stops = [ 120, 123 ];
	const silent = new Set( JSON.parse( localStorage.getItem( 'piano-silent' ) ?? '[]' ) );
	const held = new Map(), busy = new Set(), steps = new Map();
	let access = null;
	const all = { play: () => {}, changed: () => {}, heard: () => {} };
	const isThere = input => input.state !== 'disconnected';
	const inputs = () => access ? [ ...access.inputs.values() ].filter( isThere ) : [];

	const toEvent = ( status, one, two, time = performance.now() ) => {
		const ms = Math.round( time ) & 0xffff;
		return Uint8Array.of( status, one, two, ms & 255, ms >> 8 );
	};

	function take( input, data, time ) {
		const kind = data[0] & 0xf0, isPedal = kind === 0xb0 && pedals.includes( data[1] );
		if ( data.length === 3 && kind === 0xb0 && stops.includes( data[1] ) ) return letGo( input.id, data[1] );
		if ( data.length < 3 || kind !== 0x90 && kind !== 0x80 && !isPedal ) return;
		if ( isPedal ) {
			// A pedal sends every little move. The piano knows nine steps of the sustain pedal, and whether the others are down
			const step = data[1] === 64 ? Math.min( 8, Math.max( 0, Math.trunc( ( data[2] - 32 ) / 4 ) ) ) : data[2] >= 64 ? 8 : 0;
			const name = input.id + ' ' + data[1];
			if ( ( steps.get( name ) ?? 0 ) === step ) return;
			steps.set( name, step );
		}
		all.play( toEvent( data[0], data[1], data[2], time ) );
		const down = held.get( input.id ) ?? held.set( input.id, new Set() ).get( input.id );
		const name = ( isPedal ? 'pedal ' : 'key ' ) + data[1], isDown = kind !== 0x80 && data[2] > 0;
		if ( isDown ) down.add( name );
		else down.delete( name );
		if ( isDown ) all.heard( isPedal, data[1], data[2] );
	}

	// Everything is up: a player said so, or a keyboard was unplugged or switched off here
	function letGo( id, how = 123 ) {
		if ( !held.has( id ) ) return;
		all.play( toEvent( 0xb0, how, 0 ) );
		held.delete( id );
		for ( const pedal of pedals ) steps.delete( id + ' ' + pedal );
	}

	async function listen( input ) {
		input.onmidimessage = event => take( input, event.data, event.timeStamp );
		const wasBusy = busy.has( input.id );
		try {
			await input.open();
			busy.delete( input.id );
		}
		catch { busy.add( input.id ); }
		if ( wasBusy !== busy.has( input.id ) ) all.changed();
	}

	function look() {
		const there = inputs();
		for ( const id of [ ...held.keys() ] ) if ( !there.some( input => input.id === id ) ) letGo( id );
		for ( const input of there ) {
			if ( silent.has( input.name ) ) input.onmidimessage = null;
			else if ( !input.onmidimessage || busy.has( input.id ) ) listen( input );
		}
		all.changed();
	}

	return Object.assign( all, {
		canAsk: 'requestMIDIAccess' in navigator,
		isOn: () => access !== null,
		list: () => inputs().map( input => ( { name: input.name || 'MIDI keyboard', isOn: !silent.has( input.name ), isBusy: busy.has( input.id ) } ) ),
		names: () => all.list().filter( one => one.isOn && !one.isBusy ).map( one => one.name ).join( ', ' ).slice( 0, 120 ),

		// The browser asks the player, unless it did before
		async start() {
			access = await navigator.requestMIDIAccess();
			access.onstatechange = look;
			look();
		},
		async mayStart() {
			try { return ( await navigator.permissions.query( { name: 'midi' } ) ).state === 'granted'; }
			catch { return false; }
		},
		set( name, isOn ) {
			if ( isOn ) silent.delete( name );
			else {
				silent.add( name );
				for ( const input of inputs() ) if ( input.name === name ) letGo( input.id );
			}
			localStorage.setItem( 'piano-silent', JSON.stringify( [ ...silent ] ) );
			look();
		}
	} );
} )();
