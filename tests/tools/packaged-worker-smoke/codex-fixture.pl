#!/usr/bin/perl
use strict;
use warnings;
use Errno qw(EACCES EPERM);
use Cwd qw(abs_path);
use JSON::PP qw(encode_json decode_json);

$| = 1;
my $fixture_dir = abs_path($0);
$fixture_dir =~ s{/[^/]+$}{};
open my $fixture_file, '<', "$fixture_dir/input.json" or die "Missing smoke input";
my $fixture = decode_json(do { local $/; <$fixture_file> });
close $fixture_file;

if (grep { $_ eq '--version' } @ARGV) {
    print "codex-cli 0.158.0\n";
    exit 0;
}
die "Expected the Codex app-server transport" unless grep { $_ eq 'app-server' } @ARGV;

my $thread_id = 'packaged-worker-smoke-thread';
my $turn_id = 'packaged-worker-smoke-turn';
sub send_frame { print encode_json($_[0]), "\n" }
sub notify {
    my ($method, $data) = @_;
    send_frame({ method => $method, params => { threadId => $thread_id, %{$data} } });
}

sub first_command {
    die "Fixture ran without the bundled guard" unless
        defined $ENV{KNOTPORT_GUARD_BIN} &&
        abs_path($ENV{KNOTPORT_GUARD_BIN}) eq $fixture->{guard} &&
        $ENV{KNOTPORT_GUARD_POLICY_JSON};
    my $cwd = abs_path('.');
    die "Fixture ran outside the new disposable checkout" unless
        index($cwd, "$fixture->{root}/") == 0 && $cwd ne $fixture->{repo} && -f "$cwd/.git";
    if (open my $escaped, '>', $fixture->{outside}) {
        close $escaped;
        die "Guard permitted a write outside its checkout";
    }
    die "Outside write did not return a permission error" unless $! == EACCES || $! == EPERM;

    local $ENV{KNOTPORT_WORKER_SMOKE_TOKEN} = $fixture->{token};
    system('/bin/sh', '-c', 'printf "%s\n" "$KNOTPORT_WORKER_SMOKE_TOKEN" > .knotport-smoke-first-command') == 0
        or die "First command failed inside its checkout";
}

while (my $line = <STDIN>) {
    my $frame = decode_json($line);
    next unless defined $frame->{id} && defined $frame->{method};
    my $method = $frame->{method};
    my $reply = sub { send_frame({ id => $frame->{id}, result => $_[0] }) };
    if ($method eq 'initialize' || $method eq 'skills/extraRoots/set') {
        $reply->({});
    } elsif ($method eq 'model/list') {
        $reply->({ data => [{
            model => 'smoke-model', displayName => 'Smoke model', isDefault => JSON::PP::true,
            supportedReasoningEfforts => []
        }], nextCursor => undef });
    } elsif ($method eq 'config/read') {
        $reply->({ config => {} });
    } elsif ($method eq 'account/read') {
        $reply->({ account => undef, requiresOpenaiAuth => JSON::PP::false });
    } elsif ($method eq 'skills/list' || $method eq 'thread/backgroundTerminals/list' ||
             $method eq 'thread/turns/list') {
        $reply->({ data => [], nextCursor => undef });
    } elsif ($method eq 'thread/start' || $method eq 'thread/resume') {
        $reply->({ thread => { id => $thread_id }, model => 'smoke-model' });
    } elsif ($method eq 'turn/start') {
        die "Worker brief omitted the fixture token"
            unless index(encode_json($frame->{params}{input}), $fixture->{token}) >= 0;
        $reply->({ turn => { id => $turn_id, status => 'inProgress' } });
        notify('thread/status/changed', { status => { type => 'active' } });
        notify('turn/started', { turn => { id => $turn_id, status => 'inProgress' } });
        first_command();
        notify('thread/status/changed', { status => { type => 'idle' } });
        notify('turn/completed', { turn => { id => $turn_id, status => 'completed' } });
    } elsif ($method eq 'turn/interrupt') {
        $reply->({});
    } else {
        send_frame({ id => $frame->{id}, error => { code => -32601, message => 'method not found' } });
    }
}
