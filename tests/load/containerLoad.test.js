/**
 * Container Load Testing Suite
 * Tests system performance under realistic load conditions
 */

const axios = require('axios');
const { performance } = require('perf_hooks');

// Configuration
const config = {
  baseUrl: process.env.API_URL || 'http://localhost:5000',
  concurrentUsers: parseInt(process.env.CONCURRENT_USERS) || 10,
  projectsPerUser: parseInt(process.env.PROJECTS_PER_USER) || 2,
  testDuration: parseInt(process.env.TEST_DURATION) || 60000, // 1 minute
  rampUpTime: parseInt(process.env.RAMP_UP_TIME) || 5000, // 5 seconds
};

// Metrics collection
const metrics = {
  requests: {
    total: 0,
    successful: 0,
    failed: 0,
  },
  responseTimes: [],
  containerAssignments: [],
  poolStats: [],
  errors: [],
};

/**
 * Generate auth token for test user
 */
async function getAuthToken(userId) {
  try {
    const response = await axios.post(`${config.baseUrl}/api/auth/login`, {
      email: `testuser${userId}@loadtest.com`,
      password: 'testpassword123',
    });
    return response.data.token;
  } catch (error) {
    // Create user if doesn't exist
    try {
      const signupResponse = await axios.post(`${config.baseUrl}/api/auth/register`, {
        name: `Load Test User ${userId}`,
        email: `testuser${userId}@loadtest.com`,
        password: 'testpassword123',
      });
      return signupResponse.data.token;
    } catch (signupError) {
      throw new Error(`Auth failed for user ${userId}: ${signupError.message}`);
    }
  }
}

/**
 * Create a project with container assignment
 */
async function createProjectWithContainer(token, framework, projectNum) {
  const startTime = performance.now();
  
  try {
    const response = await axios.post(
      `${config.baseUrl}/api/projects`,
      {
        name: `Load Test Project ${projectNum} - ${Date.now()}`,
        description: 'Load testing project',
        framework: framework,
      },
      {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 30000,
      }
    );

    const duration = performance.now() - startTime;
    
    metrics.requests.total++;
    metrics.requests.successful++;
    metrics.responseTimes.push(duration);
    metrics.containerAssignments.push({
      framework,
      duration,
      projectId: response.data._id || response.data.project?._id,
      timestamp: Date.now(),
    });

    return response.data;
  } catch (error) {
    const duration = performance.now() - startTime;
    
    metrics.requests.total++;
    metrics.requests.failed++;
    metrics.responseTimes.push(duration);
    metrics.errors.push({
      operation: 'createProject',
      error: error.message,
      status: error.response?.status,
      timestamp: Date.now(),
    });

    return null;
  }
}

/**
 * Start a project container
 */
async function startContainer(token, projectId) {
  const startTime = performance.now();
  
  try {
    const response = await axios.post(
      `${config.baseUrl}/api/projects/${projectId}/container/start`,
      {},
      {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 30000,
      }
    );

    const duration = performance.now() - startTime;
    
    metrics.requests.total++;
    metrics.requests.successful++;
    metrics.responseTimes.push(duration);

    return response.data;
  } catch (error) {
    const duration = performance.now() - startTime;
    
    metrics.requests.total++;
    metrics.requests.failed++;
    metrics.responseTimes.push(duration);
    metrics.errors.push({
      operation: 'startContainer',
      projectId,
      error: error.message,
      status: error.response?.status,
      timestamp: Date.now(),
    });

    return null;
  }
}

/**
 * Execute code in container
 */
async function executeInContainer(token, projectId, code) {
  const startTime = performance.now();
  
  try {
    const response = await axios.post(
      `${config.baseUrl}/api/projects/${projectId}/container/exec`,
      { command: code },
      {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 60000,
      }
    );

    const duration = performance.now() - startTime;
    
    metrics.requests.total++;
    metrics.requests.successful++;
    metrics.responseTimes.push(duration);

    return response.data;
  } catch (error) {
    const duration = performance.now() - startTime;
    
    metrics.requests.total++;
    metrics.requests.failed++;
    metrics.responseTimes.push(duration);
    metrics.errors.push({
      operation: 'executeInContainer',
      projectId,
      error: error.message,
      status: error.response?.status,
      timestamp: Date.now(),
    });

    return null;
  }
}

/**
 * Stop a container
 */
async function stopContainer(token, projectId) {
  const startTime = performance.now();
  
  try {
    const response = await axios.post(
      `${config.baseUrl}/api/projects/${projectId}/container/stop`,
      {},
      {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 15000,
      }
    );

    const duration = performance.now() - startTime;
    
    metrics.requests.total++;
    metrics.requests.successful++;
    metrics.responseTimes.push(duration);

    return response.data;
  } catch (error) {
    const duration = performance.now() - startTime;
    
    metrics.requests.total++;
    metrics.requests.failed++;
    metrics.responseTimes.push(duration);
    metrics.errors.push({
      operation: 'stopContainer',
      projectId,
      error: error.message,
      status: error.response?.status,
      timestamp: Date.now(),
    });

    return null;
  }
}

/**
 * Get pool statistics
 */
async function getPoolStats() {
  try {
    const response = await axios.get(`${config.baseUrl}/api/containers/pool/stats`);
    metrics.poolStats.push({
      ...response.data,
      timestamp: Date.now(),
    });
    return response.data;
  } catch (error) {
    // Pool stats endpoint might require admin auth
    return null;
  }
}

/**
 * Simulate a single user session
 */
async function simulateUser(userId) {
  console.log(`Starting user ${userId} simulation...`);
  
  const userMetrics = {
    userId,
    projects: [],
    startTime: Date.now(),
  };

  try {
    // Get auth token
    const token = await getAuthToken(userId);
    
    // Create projects with different frameworks
    const frameworks = ['nodejs', 'python', 'nextjs'];
    
    for (let i = 0; i < config.projectsPerUser; i++) {
      const framework = frameworks[i % frameworks.length];
      
      // Create project
      const project = await createProjectWithContainer(token, framework, i);
      if (project) {
        const projectId = project._id || project.project?._id;
        userMetrics.projects.push({ projectId, framework });

        // Start container
        await startContainer(token, projectId);

        // Execute some code
        const testCode = framework === 'python' 
          ? 'python -c "print(\'Hello from load test\')"'
          : 'node -e "console.log(\'Hello from load test\')"';
        
        await executeInContainer(token, projectId, testCode);

        // Random delay between operations (100-500ms)
        await sleep(100 + Math.random() * 400);
      }
    }

    // Wait for test duration
    const elapsed = Date.now() - userMetrics.startTime;
    if (elapsed < config.testDuration) {
      await sleep(config.testDuration - elapsed);
    }

    // Cleanup: stop containers
    for (const { projectId } of userMetrics.projects) {
      await stopContainer(token, projectId);
    }

  } catch (error) {
    console.error(`User ${userId} simulation failed:`, error.message);
    metrics.errors.push({
      operation: 'userSimulation',
      userId,
      error: error.message,
      timestamp: Date.now(),
    });
  }

  userMetrics.endTime = Date.now();
  userMetrics.duration = userMetrics.endTime - userMetrics.startTime;
  
  return userMetrics;
}

/**
 * Pool Depletion Test
 * Tests system behavior when container pool is exhausted
 */
async function runPoolDepletionTest() {
  console.log('\n=== Pool Depletion Test ===\n');
  
  const results = {
    startTime: Date.now(),
    projectsCreated: 0,
    poolExhaustedAt: null,
    recoveryTime: null,
    errors: [],
  };

  try {
    const token = await getAuthToken(999);
    const poolSize = 10; // Expected pool size

    // Create more projects than pool size
    for (let i = 0; i < poolSize + 5; i++) {
      const startTime = performance.now();
      
      try {
        const project = await createProjectWithContainer(token, 'nodejs', i);
        const duration = performance.now() - startTime;
        
        results.projectsCreated++;
        console.log(`Project ${i + 1}: Created in ${duration.toFixed(2)}ms`);

        // Detect when we've exhausted the pool (longer creation time)
        if (duration > 5000 && !results.poolExhaustedAt) {
          results.poolExhaustedAt = i + 1;
          console.log(`Pool likely exhausted at project ${i + 1}`);
        }
      } catch (error) {
        results.errors.push({
          projectNum: i + 1,
          error: error.message,
        });
      }

      await sleep(100);
    }

    // Wait for pool to recover
    console.log('\nWaiting for pool recovery...');
    const recoveryStart = Date.now();
    
    let recovered = false;
    for (let i = 0; i < 30 && !recovered; i++) {
      await sleep(2000);
      const stats = await getPoolStats();
      if (stats && stats.ready && stats.ready.total >= poolSize * 0.8) {
        recovered = true;
        results.recoveryTime = Date.now() - recoveryStart;
        console.log(`Pool recovered in ${results.recoveryTime}ms`);
      }
    }

  } catch (error) {
    console.error('Pool depletion test failed:', error.message);
    results.errors.push({ error: error.message });
  }

  results.endTime = Date.now();
  results.duration = results.endTime - results.startTime;
  
  return results;
}

/**
 * Concurrent Access Test
 * Tests multiple users accessing the same project
 */
async function runConcurrentAccessTest(projectId, numUsers = 5) {
  console.log('\n=== Concurrent Access Test ===\n');
  
  const results = {
    projectId,
    numUsers,
    accessResults: [],
    errors: [],
  };

  const accessPromises = [];
  
  for (let i = 0; i < numUsers; i++) {
    accessPromises.push(
      (async () => {
        const startTime = performance.now();
        
        try {
          const token = await getAuthToken(100 + i);
          
          // Try to access the project
          const response = await axios.get(
            `${config.baseUrl}/api/projects/${projectId}`,
            {
              headers: { Authorization: `Bearer ${token}` },
              timeout: 10000,
            }
          );

          const duration = performance.now() - startTime;
          
          return {
            userId: 100 + i,
            success: true,
            duration,
            status: response.status,
          };
        } catch (error) {
          const duration = performance.now() - startTime;
          
          return {
            userId: 100 + i,
            success: false,
            duration,
            error: error.message,
            status: error.response?.status,
          };
        }
      })()
    );
  }

  results.accessResults = await Promise.all(accessPromises);
  results.successCount = results.accessResults.filter(r => r.success).length;
  results.failCount = results.accessResults.filter(r => !r.success).length;
  results.avgResponseTime = results.accessResults.reduce((sum, r) => sum + r.duration, 0) / numUsers;

  return results;
}

/**
 * Network Resilience Test
 * Tests behavior during network issues
 */
async function runNetworkResilienceTest() {
  console.log('\n=== Network Resilience Test ===\n');
  
  const results = {
    scenarios: [],
  };

  // Test 1: Timeout handling
  console.log('Testing timeout handling...');
  try {
    const response = await axios.post(
      `${config.baseUrl}/api/projects`,
      { name: 'Timeout Test', framework: 'nodejs' },
      { 
        timeout: 100, // Very short timeout
        headers: { Authorization: 'Bearer test-token' },
      }
    );
    results.scenarios.push({ test: 'timeout', result: 'no timeout occurred' });
  } catch (error) {
    results.scenarios.push({
      test: 'timeout',
      result: error.code === 'ECONNABORTED' ? 'handled correctly' : error.message,
    });
  }

  // Test 2: Retry logic
  console.log('Testing retry logic...');
  let retryCount = 0;
  const maxRetries = 3;
  let success = false;

  while (retryCount < maxRetries && !success) {
    try {
      const response = await axios.get(`${config.baseUrl}/api/health`);
      success = true;
      results.scenarios.push({ test: 'retry', result: `success after ${retryCount + 1} attempts` });
    } catch (error) {
      retryCount++;
      if (retryCount < maxRetries) {
        await sleep(1000 * retryCount); // Exponential backoff
      }
    }
  }

  if (!success) {
    results.scenarios.push({ test: 'retry', result: `failed after ${maxRetries} attempts` });
  }

  return results;
}

/**
 * Calculate and display metrics summary
 */
function displayMetricsSummary() {
  console.log('\n' + '='.repeat(60));
  console.log('LOAD TEST RESULTS SUMMARY');
  console.log('='.repeat(60) + '\n');

  // Request statistics
  console.log('REQUEST STATISTICS:');
  console.log(`  Total Requests:    ${metrics.requests.total}`);
  console.log(`  Successful:        ${metrics.requests.successful} (${((metrics.requests.successful / metrics.requests.total) * 100).toFixed(2)}%)`);
  console.log(`  Failed:            ${metrics.requests.failed} (${((metrics.requests.failed / metrics.requests.total) * 100).toFixed(2)}%)`);
  console.log();

  // Response time statistics
  if (metrics.responseTimes.length > 0) {
    const sortedTimes = [...metrics.responseTimes].sort((a, b) => a - b);
    const avgTime = sortedTimes.reduce((a, b) => a + b, 0) / sortedTimes.length;
    const minTime = sortedTimes[0];
    const maxTime = sortedTimes[sortedTimes.length - 1];
    const medianTime = sortedTimes[Math.floor(sortedTimes.length / 2)];
    const p95Time = sortedTimes[Math.floor(sortedTimes.length * 0.95)];
    const p99Time = sortedTimes[Math.floor(sortedTimes.length * 0.99)];

    console.log('RESPONSE TIMES:');
    console.log(`  Min:               ${minTime.toFixed(2)}ms`);
    console.log(`  Max:               ${maxTime.toFixed(2)}ms`);
    console.log(`  Average:           ${avgTime.toFixed(2)}ms`);
    console.log(`  Median:            ${medianTime.toFixed(2)}ms`);
    console.log(`  95th Percentile:   ${p95Time.toFixed(2)}ms`);
    console.log(`  99th Percentile:   ${p99Time.toFixed(2)}ms`);
    console.log();
  }

  // Container assignment statistics
  if (metrics.containerAssignments.length > 0) {
    const avgAssignTime = metrics.containerAssignments.reduce((sum, a) => sum + a.duration, 0) / metrics.containerAssignments.length;
    
    console.log('CONTAINER ASSIGNMENTS:');
    console.log(`  Total:             ${metrics.containerAssignments.length}`);
    console.log(`  Avg Assignment:    ${avgAssignTime.toFixed(2)}ms`);
    
    // By framework
    const byFramework = {};
    for (const assignment of metrics.containerAssignments) {
      byFramework[assignment.framework] = byFramework[assignment.framework] || [];
      byFramework[assignment.framework].push(assignment.duration);
    }
    
    console.log('  By Framework:');
    for (const [framework, times] of Object.entries(byFramework)) {
      const avg = times.reduce((a, b) => a + b, 0) / times.length;
      console.log(`    ${framework}: ${times.length} containers, avg ${avg.toFixed(2)}ms`);
    }
    console.log();
  }

  // Error summary
  if (metrics.errors.length > 0) {
    console.log('ERRORS:');
    const errorsByOp = {};
    for (const error of metrics.errors) {
      errorsByOp[error.operation] = errorsByOp[error.operation] || 0;
      errorsByOp[error.operation]++;
    }
    
    for (const [op, count] of Object.entries(errorsByOp)) {
      console.log(`  ${op}: ${count} errors`);
    }
    console.log();
  }

  // Pool statistics over time
  if (metrics.poolStats.length > 0) {
    console.log('POOL STATISTICS (final):');
    const finalStats = metrics.poolStats[metrics.poolStats.length - 1];
    console.log(`  Ready containers:  ${JSON.stringify(finalStats.ready || {})}`);
    console.log(`  In use:            ${JSON.stringify(finalStats.inUse || {})}`);
  }

  console.log('\n' + '='.repeat(60));
}

/**
 * Helper: Sleep for specified milliseconds
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Main load test execution
 */
async function runLoadTest() {
  console.log('='.repeat(60));
  console.log('CONTAINER LOAD TESTING SUITE');
  console.log('='.repeat(60));
  console.log(`Configuration:`);
  console.log(`  Base URL:          ${config.baseUrl}`);
  console.log(`  Concurrent Users:  ${config.concurrentUsers}`);
  console.log(`  Projects/User:     ${config.projectsPerUser}`);
  console.log(`  Test Duration:     ${config.testDuration}ms`);
  console.log(`  Ramp Up Time:      ${config.rampUpTime}ms`);
  console.log('='.repeat(60) + '\n');

  const testStartTime = Date.now();

  // Start pool stats collection in background
  const statsInterval = setInterval(getPoolStats, 5000);

  try {
    // Run concurrent user simulations with ramp-up
    console.log('Starting user simulations...\n');
    
    const userPromises = [];
    const rampUpDelay = config.rampUpTime / config.concurrentUsers;

    for (let i = 0; i < config.concurrentUsers; i++) {
      userPromises.push(
        sleep(i * rampUpDelay).then(() => simulateUser(i))
      );
    }

    const userResults = await Promise.all(userPromises);
    
    console.log('\nAll user simulations completed.\n');

    // Run additional specialized tests
    await runPoolDepletionTest();
    await runNetworkResilienceTest();

  } catch (error) {
    console.error('Load test failed:', error.message);
  } finally {
    clearInterval(statsInterval);
  }

  const totalDuration = Date.now() - testStartTime;
  console.log(`\nTotal test duration: ${(totalDuration / 1000).toFixed(2)}s`);

  // Display results
  displayMetricsSummary();

  // Return results for programmatic use
  return {
    duration: totalDuration,
    metrics,
    config,
  };
}

// Export for use as module
module.exports = {
  runLoadTest,
  runPoolDepletionTest,
  runConcurrentAccessTest,
  runNetworkResilienceTest,
  config,
  metrics,
};

// Run if executed directly
if (require.main === module) {
  runLoadTest()
    .then(results => {
      console.log('\nLoad test completed.');
      process.exit(results.metrics.requests.failed > 0 ? 1 : 0);
    })
    .catch(error => {
      console.error('Load test error:', error);
      process.exit(1);
    });
}
