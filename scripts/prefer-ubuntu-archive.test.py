import importlib.util
import contextlib
import io
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest


spec = importlib.util.spec_from_file_location('mirror_policy', Path(__file__).with_name('prefer-ubuntu-archive.py'))
policy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(policy)

NO_CLOUD_MIRRORS = ('https://archive.ubuntu.com/ubuntu/\tpriority:2\n'
                    'https://security.ubuntu.com/ubuntu/\tpriority:3\n')

SOURCES = '''# Ubuntu's signed noble archive
Types: deb
URIs: mirror+file:/etc/apt/apt-mirrors.txt
Suites: noble noble-updates noble-backports
Components: main restricted universe multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg

Types: deb
URIs: mirror+file:/etc/apt/apt-mirrors.txt
Suites: noble-security
Components: main restricted universe multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
'''


class MirrorPreferenceTests(unittest.TestCase):
    def test_known_mirrors_change_only_two_priority_digits(self):
        actual = policy.preferred_mirrors(policy.ORIGINAL)
        self.assertEqual(len(actual), len(policy.ORIGINAL))
        changes = [(a, b) for a, b in zip(policy.ORIGINAL, actual) if a != b]
        self.assertEqual(changes, [('1', '2'), ('2', '1')])
        self.assertEqual(actual.splitlines()[-1], policy.ORIGINAL.splitlines()[-1])

    def test_idempotent(self):
        self.assertEqual(policy.preferred_mirrors(policy.PREFERRED), policy.PREFERRED)

    def test_aws_hosted_layout_changes_only_two_priority_digits(self):
        aws = policy.ORIGINALS[1]
        self.assertIn('http://us-east-2.ec2.archive.ubuntu.com/ubuntu/\tpriority:1\n', aws)
        actual = policy.preferred_mirrors(aws)
        self.assertEqual(actual, policy.PREFERREDS[1])
        self.assertEqual(len(actual), len(aws))
        self.assertEqual(len([(a, b) for a, b in zip(aws, actual) if a != b]), 2)
        self.assertEqual(policy.preferred_mirrors(policy.PREFERREDS[1]), policy.PREFERREDS[1])

    def test_additional_aws_runners_swap_only_archive_priorities(self):
        for region in ('us-east-1', 'us-west-2'):
            with self.subTest(region=region):
                cloud = f'http://{region}.ec2.archive.ubuntu.com/ubuntu/'
                original = cloud + '\tpriority:1\n' + NO_CLOUD_MIRRORS
                preferred = (cloud + '\tpriority:2\n'
                             'https://archive.ubuntu.com/ubuntu/\tpriority:1\n'
                             'https://security.ubuntu.com/ubuntu/\tpriority:3\n')
                self.assertEqual(policy.preferred_mirrors(original), preferred)
                self.assertEqual(policy.preferred_mirrors(preferred), preferred)

    def test_additional_aws_layouts_are_literal_before_any_apt_action(self):
        with tempfile.TemporaryDirectory() as directory:
            mirrors = Path(directory) / 'mirrors'
            sources = Path(directory) / 'sources'
            sources.write_text(SOURCES)
            for region in ('us-east-1', 'us-west-2'):
                first = f'http://{region}.ec2.archive.ubuntu.com/ubuntu/\tpriority:1\n'
                original = first + NO_CLOUD_MIRRORS
                preferred = first.replace('priority:1', 'priority:2') + NO_CLOUD_MIRRORS.replace('priority:2', 'priority:1')
                for text in [first + original, original.replace(region, 'us-west-1'),
                             original.replace('http://', 'https://'),
                             original.replace('priority:3', 'priority:1'),
                             original.replace('\t', ' '), original.rstrip('\n'),
                             original.replace('\n', '\r\n'), original.replace('\n', '\r', 1),
                             preferred.replace('\n', '\r\n')]:
                    with self.subTest(text=text):
                        mirrors.write_bytes(text.encode())
                        with self.assertRaisesRegex(ValueError, 'Unexpected Ubuntu mirror list'):
                            policy.configure(mirrors, sources, lambda *a, **kw: self.fail('apt-config was reached'))
                        self.assertEqual(mirrors.read_bytes(), text.encode())

    def test_regional_fixture_writes_once_and_preserves_sources(self):
        for region in ('us-east-1', 'us-west-2'):
            with self.subTest(region=region), tempfile.TemporaryDirectory() as directory:
                mirrors, sources = Path(directory) / 'mirrors', Path(directory) / 'sources'
                cloud = f'http://{region}.ec2.archive.ubuntu.com/ubuntu/'
                mirrors.write_bytes((cloud + '\tpriority:1\n' + NO_CLOUD_MIRRORS).encode())
                sources.write_bytes(SOURCES.encode())
                writes = []

                def run(args, **options):
                    if args[0] == 'apt-config':
                        return SimpleNamespace(stdout='')
                    self.assertEqual(args, ['sudo', 'tee', str(mirrors)])
                    writes.append(options['input'])
                    mirrors.write_bytes(options['input'].encode())

                with contextlib.redirect_stdout(io.StringIO()):
                    policy.configure(mirrors, sources, run)
                    policy.configure(mirrors, sources, run)
                expected = cloud + '\tpriority:2\n' + NO_CLOUD_MIRRORS.replace('priority:2', 'priority:1')
                self.assertEqual(writes, [expected])
                self.assertEqual(mirrors.read_bytes(), expected.encode())
                self.assertEqual(sources.read_bytes(), SOURCES.encode())

    def test_mixed_or_unknown_cloud_mirrors_are_rejected(self):
        azure, aws = policy.ORIGINALS
        for text in [azure.splitlines(True)[0] + aws,
                     aws.replace('us-east-2.ec2.archive', 'eu-west-1.ec2.archive'),
                     aws.replace('http://us-east-2', 'https://us-east-2')]:
            with self.subTest(text=text), self.assertRaises(ValueError):
                policy.preferred_mirrors(text)

    def test_layout_without_a_cloud_mirror_is_left_unchanged(self):
        self.assertEqual(policy.preferred_mirrors(NO_CLOUD_MIRRORS), NO_CLOUD_MIRRORS)
        self.assertNotIn('priority:1', NO_CLOUD_MIRRORS)

    def test_configure_requires_lf_in_the_official_no_cloud_layout(self):
        with tempfile.TemporaryDirectory() as directory:
            mirrors = Path(directory) / 'mirrors'
            sources = Path(directory) / 'sources'
            sources.write_text(SOURCES)
            for endings in [('\r\n', '\r\n'), ('\r', '\r'), ('\n', '\r\n')]:
                raw = ''.join(line + end for line, end in zip(NO_CLOUD_MIRRORS.splitlines(), endings)).encode()
                mirrors.write_bytes(raw)
                with self.subTest(endings=endings), self.assertRaisesRegex(ValueError, 'Unexpected Ubuntu mirror list'):
                    policy.configure(mirrors, sources, lambda *args, **kwargs: self.fail('apt-config was reached'))
                self.assertEqual(mirrors.read_bytes(), raw)

    def test_variants_of_the_no_cloud_layout_are_rejected(self):
        for text in [NO_CLOUD_MIRRORS.replace('priority:2', 'priority:1'),
                     NO_CLOUD_MIRRORS + 'http://other.example/ubuntu/\tpriority:4\n',
                     NO_CLOUD_MIRRORS.replace('https://archive', 'http://archive'),
                     'https://security.ubuntu.com/ubuntu/\tpriority:3\n']:
            with self.subTest(text=text), self.assertRaises(ValueError):
                policy.preferred_mirrors(text)

    def test_unexpected_mirror_lists_are_rejected(self):
        for text in ['', policy.ORIGINAL * 2, policy.ORIGINAL.replace('priority:1', 'priority:9'),
                     policy.ORIGINAL.replace('https://archive.ubuntu.com', 'https://other.example'),
                     policy.ORIGINAL.replace('priority:3', 'priority:2'),
                     policy.ORIGINAL.replace('https://security.ubuntu.com/ubuntu/\tpriority:3\n', '')]:
            with self.subTest(text=text), self.assertRaises(ValueError):
                policy.preferred_mirrors(text)

    def test_fixture_write_preserves_sources_and_only_queries_public_settings(self):
        with tempfile.TemporaryDirectory() as directory:
            mirrors, sources = Path(directory) / 'mirrors', Path(directory) / 'sources'
            mirrors.write_text(policy.ORIGINAL)
            sources.write_text(SOURCES)
            calls = []

            def run(args, **options):
                calls.append(args)
                if args[0] == 'apt-config':
                    self.assertEqual(args, ['apt-config', 'shell', 'APT_RETRIES', 'Acquire::Retries',
                        'APT_HTTP_TIMEOUT', 'Acquire::http::Timeout', 'APT_HTTPS_TIMEOUT', 'Acquire::https::Timeout'])
                    return SimpleNamespace(stdout="APT_RETRIES='1'\nAPT_HTTP_TIMEOUT='15'\nAPT_HTTPS_TIMEOUT='15'\n")
                self.assertEqual(args, ['sudo', 'tee', str(mirrors)])
                mirrors.write_text(options['input'])
                return SimpleNamespace(returncode=0)

            with contextlib.redirect_stdout(io.StringIO()):
                policy.configure(mirrors, sources, run)
                policy.configure(mirrors, sources, run)
            self.assertEqual(mirrors.read_text(), policy.PREFERRED)
            self.assertEqual(sources.read_bytes(), SOURCES.encode())
            self.assertEqual(sum(args[0] == 'sudo' for args in calls), 1)

    def test_unexpected_fixture_configuration_does_not_write(self):
        for bad_mirrors, bad_sources in [(policy.ORIGINAL + '# unexpected\n', SOURCES),
                                        (policy.ORIGINAL, SOURCES + 'Trusted: yes\n')]:
            with self.subTest(bad_mirrors=bad_mirrors), tempfile.TemporaryDirectory() as directory:
                mirrors, sources = Path(directory) / 'mirrors', Path(directory) / 'sources'
                mirrors.write_text(bad_mirrors)
                sources.write_text(bad_sources)
                def forbidden_run(*args, **kwargs):
                    self.fail('unexpected configuration must fail before any subprocess/write')
                with self.assertRaises(ValueError):
                    policy.configure(mirrors, sources, forbidden_run)
                self.assertEqual(mirrors.read_text(), bad_mirrors)
                self.assertEqual(sources.read_text(), bad_sources)

    def test_unexpected_source_or_trust_policy_is_rejected(self):
        for text in ['', SOURCES.replace('noble-security', 'jammy-security'),
                     SOURCES.replace('ubuntu-archive-keyring.gpg', 'other-key.gpg'),
                     SOURCES.replace('mirror+file:/etc/apt/apt-mirrors.txt', 'http://other.example/'),
                     SOURCES + 'Trusted: yes\n', SOURCES.replace('Types: deb', 'Types: deb\nTypes: deb')]:
            with self.subTest(text=text), self.assertRaises(ValueError):
                policy.validate_sources(text)

    def test_only_github_hosted_ubuntu24_x64_is_supported(self):
        supported = ['ID=ubuntu\nVERSION_ID="24.04"\n', 'github-hosted', 'Linux', 'x86_64', 'true']
        policy.validate_host(*supported)
        for index, value in [(0, 'ID=ubuntu\nVERSION_ID="26.04"\n'), (1, 'self-hosted'),
                             (2, 'Windows'), (3, 'aarch64'), (4, None)]:
            wrong = supported[:]
            wrong[index] = value
            with self.subTest(index=index), self.assertRaises(ValueError):
                policy.validate_host(*wrong)


if __name__ == '__main__':
    unittest.main()
