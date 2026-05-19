const express = require('express')
const sqlite3 = require('sqlite3')
const {open} = require('sqlite')
const bcrypt = require('bcrypt')
const jwt = require('jsonwebtoken')
const path = require('path')

const app = express()
app.use(express.json())

const dbPath = path.join(__dirname, 'twitterClone.db')
let db = null

const initializeDBAndServer = async () => {
  try {
    db = await open({
      filename: dbPath,
      driver: sqlite3.Database,
    })
    app.listen(3000, () => {
      console.log('Server running at http://localhost:3000/')
    })
  } catch (e) {
    console.log(`DB Error: ${e.message}`)
    process.exit(1)
  }
}

initializeDBAndServer()

app.post('/register/', async (request, response) => {
  const {username, password, name, gender} = request.body
  if (password.length < 6) {
    response.status(400)
    response.send('Password is too short')
    return
  }
  const hashedPassword = await bcrypt.hash(password, 10)
  const selectUserQuery = `SELECT * FROM user WHERE username = '${username}'`
  const dbUser = await db.get(selectUserQuery)
  if (dbUser === undefined) {
    const createUserQuery = `
      INSERT INTO 
        user (username, password, name, gender) 
      VALUES ('${username}', '${hashedPassword}', '${name}', '${gender}')`
    await db.run(createUserQuery)
    response.status(200)
    response.send('User created successfully')
  } else {
    response.status(400)
    response.send('User already exists')
  }
})

app.post('/login/', async (request, response) => {
  const {username, password} = request.body
  const selectUserQuery = `SELECT * FROM user WHERE username = '${username}'`
  const dbUser = await db.get(selectUserQuery)
  if (dbUser === undefined) {
    response.status(400)
    response.send('Invalid user')
  } else {
    const isPasswordMatched = await bcrypt.compare(password, dbUser.password)
    if (isPasswordMatched) {
      const payload = {username: username}
      const jwtToken = jwt.sign(payload, 'MY_SECRET_KEY')
      response.send({jwtToken})
    } else {
      response.status(400)
      response.send('Invalid password')
    }
  }
})

const authenticateToken = async (request, response, next) => {
  let jwtToken
  const authHeader = request.headers['authorization']
  if (authHeader !== undefined) {
    jwtToken = authHeader.split(' ')[1]
  }
  if (jwtToken === undefined) {
    response.status(401)
    response.send('Invalid JWT Token')
  } else {
    jwt.verify(jwtToken, 'MY_SECRET_KEY', async (error, payload) => {
      if (error) {
        response.status(401)
        response.send('Invalid JWT Token')
      } else {
        request.username = payload.username
        const userQuery = `SELECT user_id FROM user WHERE username = '${request.username}'`
        const user = await db.get(userQuery)
        request.userId = user.user_id
        next()
      }
    })
  }
}

app.get('/user/tweets/feed/', authenticateToken, async (request, response) => {
  const {userId} = request
  const getQuery = `
    SELECT user.username, tweet.tweet, tweet.date_time AS dateTime
    FROM follower
     JOIN tweet ON follower.following_user_id = tweet.user_id
     JOIN user ON user.user_id = tweet.user_id
     follower.follower_user_id = ${userId}
    LIMIT 4;
  `
  const dbResponse = await db.all(getQuery)
  response.send(dbResponse)
})

app.get('/user/following/', authenticateToken, async (request, response) => {
  const {userId} = request
  const getQuery = `
    SELECT name FROM user
    WHERE user_id IN (
      SELECT following_user_id FROM follower WHERE follower_user_id = ${userId}
    )
  `
  const dbResponse = await db.all(getQuery)
  response.send(dbResponse)
})

app.get('/user/followers/', authenticateToken, async (request, response) => {
  const {userId} = request
  const getQuery = `
    SELECT name FROM user
    WHERE user_id IN (
      SELECT follower_user_id FROM follower WHERE following_user_id = ${userId}
    )
  `
  const dbResponse = await db.all(getQuery)
  response.send(dbResponse)
})

app.get('/tweets/:tweetId/', authenticateToken, async (request, response) => {
  const {tweetId} = request.params
  const {userId} = request
  const accessCheckQuery = `
    SELECT * FROM tweet
    WHERE tweet_id = ${tweetId} AND user_id IN (
      SELECT following_user_id FROM follower WHERE follower_user_id = ${userId}
    )
  `
  const accessCheck = await db.get(accessCheckQuery)
  if (!accessCheck) {
    response.status(401)
    response.send('Invalid Request')
    return
  }

  const tweetQuery = `
    SELECT tweet.tweet,
           COUNT(DISTINCT like.like_id) AS likes,
           COUNT(DISTINCT reply.reply_id) AS replies,
           tweet.date_time AS dateTime
    FROM tweet
    LEFT JOIN like ON tweet.tweet_id = like.tweet_id
    LEFT JOIN reply ON tweet.tweet_id = reply.tweet_id
    WHERE tweet.tweet_id = ${tweetId}
    GROUP BY tweet.tweet_id
  `
  const dbResponse = await db.get(tweetQuery)
  response.send(dbResponse)
})

app.get(
  '/tweets/:tweetId/likes/',
  authenticateToken,
  async (request, response) => {
    const {tweetId} = request.params
    const accessCheckQuery = `
    SELECT * FROM tweet
    WHERE tweet_id = ${tweetId} AND user_id IN (
      SELECT following_user_id FROM follower WHERE follower_user_id = ${userId}
    )
  `
    const accessCheck = await db.get(accessCheckQuery)
    if (!accessCheck) {
      response.status(401)
      response.send('Invalid Request')
      return
    }
    const likesQuery = `
    SELECT user.username
    FROM like
    JOIN user ON like.user_id = user.user_id
    WHERE like.tweet_id = ${tweetId}
  `
    const likedUsers = await db.all(likesQuery)
    const usernames = likedUsers.map(user => user.username)
    response.send({likes: usernames})
  },
)
app.get(
  '/tweets/:tweetId/replies/',
  authenticateToken,
  async (request, response) => {
    const {tweetId} = request.params
    const {userId} = request
    const accessQuery = `
    SELECT * FROM tweet
    WHERE tweet_id = ${tweetId} AND user_id IN (
      SELECT following_user_id FROM follower WHERE follower_user_id = ${userId}
    )
  `
    const access = await db.get(accessQuery)
    if (!access) {
      response.status(401)
      response.send('Invalid Request')
      return
    }
    const repliesQuery = `
    SELECT user.name, reply.reply
    FROM reply
    JOIN user ON reply.user_id = user.user_id
    WHERE reply.tweet_id = ${tweetId}
  `
    const replies = await db.all(repliesQuery)
    response.send({replies})
  },
)

app.get('/user/tweets/', authenticateToken, async (request, response) => {
  const {userId} = request
  const tweetsQuery = `
    SELECT 
      tweet.tweet,
      COUNT(DISTINCT like.like_id) AS likes,
      COUNT(DISTINCT reply.reply_id) AS replies,
      tweet.date_time AS dateTime
    FROM tweet
    LEFT JOIN like ON tweet.tweet_id = like.tweet_id
    LEFT JOIN reply ON tweet.tweet_id = reply.tweet_id
    WHERE tweet.user_id = ${userId}
    GROUP BY tweet.tweet_id
  `
  const tweets = await db.all(tweetsQuery)
  response.send(tweets)
})

app.post('/user/tweets/', authenticateToken, async (request, response) => {
  const {tweet} = request.body
  const {userId} = request

  const createTweetQuery = `
    INSERT INTO tweet (tweet, user_id, date_time)
    VALUES ('${tweet}', ${userId}, datetime('now'))
  `
  await db.run(createTweetQuery)
  response.status(200)
  response.send('Created a Tweet')
})

app.delete(
  '/tweets/:tweetId/',
  authenticateToken,
  async (request, response) => {
    const {tweetId} = request.params
    const {userId} = request

    const tweetQuery = `
    SELECT * FROM tweet
    WHERE tweet_id = ${tweetId} AND user_id = ${userId}
  `
    const tweet = await db.get(tweetQuery)
    if (!tweet) {
      response.status(401)
      response.send('Invalid Request')
      return
    }

    const deleteQuery = `DELETE FROM tweet WHERE tweet_id = ${tweetId}`
    await db.run(deleteQuery)
    response.send('Tweet Removed')
  },
)

module.exports = app
