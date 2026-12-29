// The direct link between the page in the player's browser and the one in the game. Files and notes only go through this link, from one program on
// this PC to the other. To find each other, both sides leave a short note at a meeting service (PeerJS's public one) in the way its own
// library does. Then each one proves that it knows the key, which is only in the address the game opened, behind the #, a part that
// browsers never send to anyone. Until both have done that, nothing else is sent or taken.
const PianoLink = ( () => {
	const service = 'wss://0.peerjs.com/peerjs?key=peerjs&version=1.5.5';
	// Goes up when an open page can't go on with the game's newest one, which is always loaded anew
	const version = 3;
	const piece = 60000, mostOnTheWay = 3 * piece, mostBytes = 60 << 20;
	const sleep = time => new Promise( done => setTimeout( done, time ) );

	function toText( bytes ) {
		let letters = '';
		for ( let i = 0; i < bytes.length; i += 8192 ) letters += String.fromCharCode( ...bytes.subarray( i, i + 8192 ) );
		return btoa( letters ).replace( /\+/g, '-' ).replace( /\//g, '_' ).replace( /=+$/, '' );
	}

	const toBytes = text => Uint8Array.from( atob( text.replace( /-/g, '+' ).replace( /_/g, '/' ) ), letter => letter.charCodeAt( 0 ) );
	const newRoom = () => [ ...crypto.getRandomValues( new Uint8Array( 12 ) ) ].map( value => value.toString( 16 ).padStart( 2, '0' ) ).join( '' );
	const newKey = () => toText( crypto.getRandomValues( new Uint8Array( 16 ) ) );
	const isRoom = ( room, key ) => /^[0-9a-f]{24}$/.test( room ?? '' ) && /^[A-Za-z0-9_-]{22}$/.test( key ?? '' );

	// Browsers slow down the clocks of pages that are out of sight, but not those of their workers
	function every( time, work ) {
		try {
			const clock = new Worker( URL.createObjectURL( new Blob( [ `setInterval( () => postMessage( 0 ), ${ time } )` ] ) ) );
			clock.onmessage = work;
			return () => clock.terminate();
		}
		catch {
			const clock = setInterval( work, time );
			return () => clearInterval( clock );
		}
	}

	const importKey = key => crypto.subtle.importKey( 'raw', toBytes( key ), { name: 'HMAC', hash: 'SHA-256' }, false, [ 'sign' ] );

	// What only someone with the key can say about this very link, whose two ends are known by their fingerprints
	async function proofOf( key, side, offer, answer ) {
		const print = sdp => /a=fingerprint:(\S+ \S+)/.exec( sdp )?.[1].toLowerCase() ?? '';
		const words = [ 'piano', side, print( offer.sdp ), print( answer.sdp ) ].join( '|' );
		return toText( new Uint8Array( await crypto.subtle.sign( 'HMAC', await importKey( key ), new TextEncoder().encode( words ) ) ) );
	}

	// What a side shows the meeting service to get its own place again after it was loaded anew. It says nothing about the key
	async function tokenOf( key, room ) {
		const sign = await crypto.subtle.sign( 'HMAC', await importKey( key ), new TextEncoder().encode( 'place|' + room ) );
		return toText( new Uint8Array( sign ) ).slice( 0, 24 );
	}

	// Keeps what comes before anyone listens
	function keep( line ) {
		line.binaryType = 'arraybuffer';
		line.early = [];
		line.onmessage = event => {
			const heard = line.heard;
			line.heard = null;
			if ( heard ) heard( event.data );
			else line.early.push( event.data );
		};
		return line;
	}

	async function prove( line, key, side, offer, answer ) {
		const heard = new Promise( ( done, fail ) => {
			line.heard = done;
			if ( line.early.length ) done( line.early.shift() );
			line.addEventListener( 'close', () => fail( new Error( 'blocked' ) ), { once: true } );
			setTimeout( () => fail( new Error( 'blocked' ) ), 8000 );
		} );
		line.send( await proofOf( key, side, offer, answer ) );
		if ( await heard !== await proofOf( key, side === 'game' ? 'browser' : 'game', offer, answer ) ) throw new Error( 'stranger' );
	}

	// One side's place at the meeting service. It's only there until the two have found each other
	class Meeting {
		constructor( name, token ) {
			this.name = name;
			this.address = `${ service }&id=${ name }&token=${ token }`;
			this.heard = () => {};
			this.gone = () => {};
		}

		async open() {
			const socket = this.socket = new WebSocket( this.address );
			await new Promise( ( done, fail ) => {
				const late = setTimeout( () => fail( new Error( 'service' ) ), 10000 );
				socket.onclose = socket.onerror = () => { clearTimeout( late ); fail( new Error( 'service' ) ); this.gone(); };
				socket.onmessage = event => {
					let note;
					try { note = JSON.parse( event.data ); } catch { return; }
					if ( note.type === 'OPEN' ) { clearTimeout( late ); done(); }
					else if ( note.type === 'EXPIRE' ) this.heard( 'EXPIRE' );
					else if ( note.type === 'OFFER' || note.type === 'ANSWER' ) this.heard( note.type, note.payload, note.src );
				};
			} );
			this.rest = every( 5000, () => socket.readyState === 1 && socket.send( '{"type":"HEARTBEAT"}' ) );
		}

		tell( to, type, description, call ) {
			const payload = { sdp: description, type: 'data', connectionId: call, browser: 'chrome' };
			if ( type === 'OFFER' ) Object.assign( payload, { label: call, reliable: true, serialization: 'raw' } );
			this.socket.send( JSON.stringify( { type, dst: to, payload } ) );
		}

		close() {
			this.rest?.();
			this.gone = () => {};
			this.socket?.close();
		}
	}

	// The description of this side once it knows how it can be reached
	async function describe( connection ) {
		if ( connection.iceGatheringState !== 'complete' ) await Promise.race( [ sleep( 2500 ), new Promise( done => connection.addEventListener( 'icegatheringstatechange', () => connection.iceGatheringState === 'complete' && done() ) ) ] );
		return { type: connection.localDescription.type, sdp: connection.localDescription.sdp };
	}

	// An open link, for files in both directions. took( { kind, name, bytes } ) says what became of a file: { ok, text }
	// Notes have a line of their own: openNotes() on the one side, played( bytes ) on the other. Both lines share one way though, so a file
	// waits while someone plays, and little of it is on the way at once. The other side says how much came, since a browser doesn't know.
	// tell( note ) is for anything else that the other side should know, and arrives at told( note )
	class Link {
		constructor( connection, line ) {
			this.connection = connection;
			this.line = line;
			this.took = async () => ( { ok: false, text: '' } );
			this.lost = () => {};
			this.played = () => {};
			this.told = () => {};
			this.isOpen = true;
			this.playedAt = -Infinity;
			this.got = 0;
			this.count = 0;
			this.answers = new Map();
			this.queue = Promise.resolve();
			this.coming = null;
			line.onmessage = event => this.hear( event.data );
			for ( const data of line.early.splice( 0 ) ) this.hear( data );
			line.onclose = () => this.close();
			connection.ondatachannel = event => this.takeNotes( event.channel );
			for ( const channel of connection.others.splice( 0 ) ) this.takeNotes( channel );
			connection.onconnectionstatechange = () => {
				if ( [ 'failed', 'closed' ].includes( connection.connectionState ) ) this.close();

				// A game that was closed doesn't say so
				else if ( connection.connectionState === 'disconnected' ) setTimeout( () => connection.connectionState !== 'connected' && this.close(), 2000 );
			};
		}

		takeNotes( channel ) {
			if ( channel.label !== 'notes' ) return channel.close();
			const hear = data => typeof data === 'string' ? this.told( JSON.parse( data ) ) : this.played( new Uint8Array( data ) );
			const early = channel.early?.splice( 0 ) ?? [];
			channel.binaryType = 'arraybuffer';
			channel.onmessage = event => hear( event.data );
			setTimeout( () => early.forEach( hear ) );
		}

		openNotes() {
			const channel = this.connection.createDataChannel( 'notes' );
			const waiting = [];

			// Notes go out at once. The very many that come while one is on its way out go together, or each would take its own time. This
			// works with a message to itself, as browsers slow down the timers of a page that isn't seen
			const later = new MessageChannel();
			let notes = [];
			later.port1.onmessage = () => {
				const all = new Uint8Array( notes.reduce( ( sum, one ) => sum + one.length, 0 ) );
				let at = 0;
				for ( const one of notes ) {
					all.set( one, at );
					at += one.length;
				}
				notes = [];
				if ( channel.readyState === 'open' ) channel.send( all );
			};
			channel.onopen = () => waiting.splice( 0 ).forEach( data => channel.send( data ) );
			return data => {
				if ( typeof data !== 'string' ) {
					this.playedAt = performance.now();
					if ( notes.push( data ) === 1 ) later.port2.postMessage( 0 );
				}
				else if ( channel.readyState === 'open' ) channel.send( data );
				else if ( channel.readyState === 'connecting' ) waiting.push( data );
			};
		}

		tell( note ) {
			if ( this.isOpen && this.line.readyState === 'open' ) this.line.send( JSON.stringify( { note } ) );
		}

		async hear( data ) {
			if ( typeof data !== 'string' ) {
				const file = this.coming;
				if ( !file || file.at + data.byteLength > file.bytes.length ) return;
				file.bytes.set( new Uint8Array( data ), file.at );
				file.at += data.byteLength;
				this.line.send( JSON.stringify( { got: file.at } ) );
				return;
			}

			const note = JSON.parse( data );
			if ( note.note ) this.told( note.note );
			else if ( note.got ) {
				this.got = note.got;
				this.wake?.();
			}
			else if ( note.file ) this.coming = note.file.size <= mostBytes ? { ...note.file, at: 0, bytes: new Uint8Array( note.file.size ) } : null;
			else if ( note.end ) {
				const file = this.coming;
				this.coming = null;
				const answer = file && file.id === note.end && file.at === file.bytes.length ? await this.took( file ) : { ok: false, text: 'It did not arrive whole' };
				if ( this.isOpen ) this.line.send( JSON.stringify( { answer: { id: note.end, ...answer } } ) );
			}
			else if ( note.answer ) {
				this.answers.get( note.answer.id )?.( note.answer );
				this.answers.delete( note.answer.id );
			}
		}

		// Sends one after the other. The answer comes when the other side has done something with it
		send( file, told = () => {} ) {
			const sent = this.queue.then( () => this.sendNow( file, told ) );
			this.queue = sent.catch( () => {} );
			return sent;
		}

		async sendNow( { kind, name, bytes }, told ) {
			if ( bytes.length > mostBytes ) return { ok: false, text: `Too big, more than ${ mostBytes >> 20 } MB` };
			if ( !this.isOpen ) return { ok: false, text: 'The piano is gone' };
			const id = ++this.count;
			this.got = 0;
			this.line.send( JSON.stringify( { file: { id, kind, name, size: bytes.length } } ) );
			for ( let at = 0; at < bytes.length; at += piece ) {
				while ( this.isOpen && performance.now() - this.playedAt < 800 ) await sleep( 100 );
				while ( this.isOpen && at - this.got >= mostOnTheWay ) await Promise.race( [ new Promise( done => this.wake = done ), sleep( 1500 ) ] );
				if ( !this.isOpen ) return { ok: false, text: 'The piano is gone' };
				this.line.send( bytes.subarray( at, at + piece ) );
				told( Math.min( 1, ( at + piece ) / bytes.length ) );
			}

			const answer = new Promise( done => this.answers.set( id, done ) );
			this.line.send( JSON.stringify( { end: id } ) );
			return answer;
		}

		close() {
			if ( !this.isOpen ) return;
			this.isOpen = false;
			this.wake?.();
			for ( const answer of this.answers.values() ) answer( { ok: false, text: 'The piano is gone' } );
			this.answers.clear();
			this.connection.close();
			this.lost();
		}
	}

	const opened = ( line, time ) => new Promise( ( done, fail ) => {
		if ( line.readyState === 'open' ) return done();
		line.addEventListener( 'open', done, { once: true } );
		setTimeout( () => fail( new Error( 'blocked' ) ), time );
	} );

	// A connection that keeps the lines which the other side opens before the link is ready for them
	function join() {
		const connection = new RTCPeerConnection();
		connection.others = [];
		connection.ondatachannel = event => connection.others.push( keep( event.channel ) );
		return connection;
	}

	// Calls the side that waits in this room, as the browser or as the game. The error is "service" when the meeting service can't be reached, "away" when the game isn't
	// there, and "blocked" when both are but can't be joined
	async function call( room, key, side = 'browser' ) {
		const name = 'dc_' + newRoom().slice( 0, 12 );
		const meeting = new Meeting( `sbp-${ room }-${ newRoom().slice( 0, 8 ) }`, newRoom() );
		const connection = join();
		try {
			await meeting.open();
			const line = keep( connection.createDataChannel( name ) );
			await connection.setLocalDescription( await connection.createOffer() );
			const offer = await describe( connection );
			const answered = new Promise( ( done, fail ) => {
				meeting.heard = ( type, note ) => type === 'ANSWER' && note?.connectionId === name ? done( note.sdp ) : type === 'EXPIRE' && fail( new Error( 'away' ) );
				meeting.gone = () => fail( new Error( 'service' ) );
				setTimeout( () => fail( new Error( 'away' ) ), 12000 );
			} );
			meeting.tell( `sbp-${ room }`, 'OFFER', offer, name );
			const answer = await answered;
			await connection.setRemoteDescription( answer );
			await opened( line, 10000 );
			await prove( line, key, side, offer, answer );
			return new Link( connection, line );
		}
		catch ( problem ) {
			connection.close();
			throw problem;
		}
		finally {
			meeting.close();
		}
	}

	// Waits for a call for this many minutes at most, or until it is stopped. Whoever has patience goes on when the service can't be reached
	async function wait( room, key, minutes, { side = 'game', stop = null, isPatient = false } = {} ) {
		const until = Date.now() + minutes * 60000, token = await tokenOf( key, room );
		for ( let failed = 0; Date.now() < until && ( isPatient || failed < 6 ) && !stop?.aborted; ) {
			const meeting = new Meeting( `sbp-${ room }`, token );
			try {
				await meeting.open();
				failed = 0;
				const link = await new Promise( ( done, fail ) => {
					meeting.gone = () => fail( new Error( 'service' ) );
					setTimeout( () => fail( new Error( 'late' ) ), until - Date.now() );
					stop?.addEventListener( 'abort', () => fail( new Error( 'stopped' ) ), { once: true } );
					meeting.heard = async ( type, note, from ) => {
						if ( type !== 'OFFER' || !note?.sdp ) return;
						const connection = join();
						try {
							const coming = new Promise( ( found, late ) => {
								connection.ondatachannel = event => {
									found( keep( event.channel ) );
									connection.ondatachannel = event => connection.others.push( keep( event.channel ) );
								};
								setTimeout( () => late( new Error( 'blocked' ) ), 12000 );
							} );
							await connection.setRemoteDescription( note.sdp );
							await connection.setLocalDescription( await connection.createAnswer() );
							const answer = await describe( connection );
							meeting.tell( from, 'ANSWER', answer, note.connectionId );
							const line = await coming;
							await opened( line, 5000 );
							await prove( line, key, side, note.sdp, answer );
							done( new Link( connection, line ) );
						}
						catch {
							connection.close();
						}
					};
				} );
				return link;
			}
			catch {
				failed++;
				if ( !stop?.aborted ) await sleep( Math.min( 60000, 2000 * failed ) );
			}
			finally {
				meeting.close();
			}
		}

		return null;
	}

	return { call, wait, isRoom, newRoom, newKey, toText, toBytes, sleep, mostBytes, version };
} )();
