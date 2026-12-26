TEST_FLAGS = --test-timeout=10000

.PHONY: test test-report

# All tests. One file: node --test tests/<file>.test.mjs
test:
	node --test $(TEST_FLAGS) tests/

# The same tests, plus a JUnit report for machines in test-results/junit.xml.
test-report:
	mkdir -p test-results
	node --test $(TEST_FLAGS) \
		--test-reporter=spec --test-reporter-destination=stdout \
		--test-reporter=junit --test-reporter-destination=test-results/junit.xml \
		tests/
